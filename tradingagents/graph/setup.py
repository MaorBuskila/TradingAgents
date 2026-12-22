# TradingAgents/graph/setup.py

from typing import Any, Dict, Optional
from langchain_core.runnables import RunnableConfig
from tradingagents.dataflows.research_run import current_run, analyst_receipts
from tradingagents.agents.utils.evidence import audit, guarded_manager, references
from langgraph.graph import END, START, StateGraph
from langgraph.prebuilt import ToolNode

from tradingagents.agents import *
from tradingagents.agents.utils.agent_states import AgentState
from tradingagents.quant_ml.optimizers.rsi_node import create_rsi_optimizer_node
from .conditional_logic import ConditionalLogic


class GraphSetup:
    """Handles the setup and configuration of the agent graph."""

    def __init__(
        self,
        quick_thinking_llm: Any,
        deep_thinking_llm: Any,
        tool_nodes: Dict[str, ToolNode],
        conditional_logic: ConditionalLogic,
    ):
        """Initialize with required components."""
        self.quick_thinking_llm = quick_thinking_llm
        self.deep_thinking_llm = deep_thinking_llm
        self.tool_nodes = tool_nodes
        self.conditional_logic = conditional_logic

    def setup_graph(
        self,
        selected_analysts=["market", "social", "news", "fundamentals"],
        config: Optional[Dict[str, Any]] = None,
    ):
        """Set up and compile the agent workflow graph.

        Args:
            selected_analysts (list): List of analyst types to include. Options are:
                - "market": Market analyst
                - "social": Social media analyst
                - "news": News analyst
                - "fundamentals": Fundamentals analyst
        """
        if len(selected_analysts) == 0:
            raise ValueError("Trading Agents Graph Setup Error: no analysts selected!")

        # RSI Optimizer node — runs once before all analysts
        rsi_optimizer_node = create_rsi_optimizer_node(config or {})

        factories = {
            "market": create_market_analyst,
            "social": create_social_media_analyst,
            "news": create_news_analyst,
            "fundamentals": create_fundamentals_analyst,
        }

        from .chat_bridge import ChatBridge

        def model(role, base):
            return base.for_role(role) if isinstance(base, ChatBridge) else base

        # Create researcher and manager nodes
        bull_researcher_node = create_bull_researcher(model("bull", self.quick_thinking_llm))
        bear_researcher_node = create_bear_researcher(model("bear", self.quick_thinking_llm))
        research_manager_node = create_research_manager(model("research_manager", self.deep_thinking_llm))
        trader_node = create_trader(model("trader", self.quick_thinking_llm))

        # Create risk analysis nodes
        aggressive_analyst = create_aggressive_debator(model("aggressive", self.quick_thinking_llm))
        neutral_analyst = create_neutral_debator(model("neutral", self.quick_thinking_llm))
        conservative_analyst = create_conservative_debator(model("conservative", self.quick_thinking_llm))
        portfolio_manager_node = create_portfolio_manager(model("portfolio_manager", self.deep_thinking_llm))

        # Create workflow
        workflow = StateGraph(AgentState)

        # Add RSI Optimizer as the very first node
        workflow.add_node("RSI Optimizer", rsi_optimizer_node)

        names = []
        for role in dict.fromkeys(selected_analysts):
            name = f"{role.capitalize()} Analyst"
            analyst = factories[role](model(role, self.quick_thinking_llm))
            workflow.add_node(name, self._isolated(role, analyst))
            names.append(name)

        # Add other nodes
        workflow.add_node("Bull Researcher", bull_researcher_node)
        workflow.add_node("Bear Researcher", bear_researcher_node)
        workflow.add_node("Research Manager", research_manager_node)
        workflow.add_node("Trader", trader_node)
        workflow.add_node("Aggressive Analyst", aggressive_analyst)
        workflow.add_node("Neutral Analyst", neutral_analyst)
        workflow.add_node("Conservative Analyst", conservative_analyst)
        workflow.add_node("Portfolio Manager", guarded_manager(portfolio_manager_node, selected_analysts))

        workflow.add_edge(START, "RSI Optimizer")
        for name in names:
            workflow.add_edge("RSI Optimizer", name)
        workflow.add_edge(names, "Bull Researcher")

        # Add remaining edges
        workflow.add_conditional_edges(
            "Bull Researcher",
            self.conditional_logic.should_continue_debate,
            {
                "Bear Researcher": "Bear Researcher",
                "Research Manager": "Research Manager",
            },
        )
        workflow.add_conditional_edges(
            "Bear Researcher",
            self.conditional_logic.should_continue_debate,
            {
                "Bull Researcher": "Bull Researcher",
                "Research Manager": "Research Manager",
            },
        )
        workflow.add_edge("Research Manager", "Trader")
        workflow.add_edge("Trader", "Aggressive Analyst")
        workflow.add_conditional_edges(
            "Aggressive Analyst",
            self.conditional_logic.should_continue_risk_analysis,
            {
                "Conservative Analyst": "Conservative Analyst",
                "Portfolio Manager": "Portfolio Manager",
            },
        )
        workflow.add_conditional_edges(
            "Conservative Analyst",
            self.conditional_logic.should_continue_risk_analysis,
            {
                "Neutral Analyst": "Neutral Analyst",
                "Portfolio Manager": "Portfolio Manager",
            },
        )
        workflow.add_conditional_edges(
            "Neutral Analyst",
            self.conditional_logic.should_continue_risk_analysis,
            {
                "Aggressive Analyst": "Aggressive Analyst",
                "Portfolio Manager": "Portfolio Manager",
            },
        )

        workflow.add_edge("Portfolio Manager", END)

        return workflow

    def _isolated(self, role, analyst):
        """Only the finished report crosses the parallel join."""
        tools = f"tools_{role}"
        field = "sentiment_report" if role == "social" else f"{role}_report"
        branch = StateGraph(AgentState)
        branch.add_node("analyst", analyst)
        branch.add_node(tools, self.tool_nodes[role])
        branch.add_edge(START, "analyst")
        branch.add_conditional_edges(
            "analyst", getattr(self.conditional_logic, f"should_continue_{role}"),
            {tools: tools, f"Msg Clear {role.capitalize()}": END},
        )
        branch.add_edge(tools, "analyst")
        graph = branch.compile(checkpointer=False)

        def collect(state: AgentState, config: RunnableConfig):
            initial = dict(state, messages=[("human", state["company_of_interest"])])
            receipts = set()
            token = analyst_receipts.set(receipts)
            try:
                result = graph.invoke(initial, config=config)
            finally:
                analyst_receipts.reset(token)
            run = current_run.get()
            if run is not None and run.on_chunk:
                run.messages.put(result["messages"][1:])
            delivered = {ref for message in result["messages"] if message.type == "tool"
                         for ref in references(message.content)}
            return {field: audit(role, receipts & delivered, result.get(field) or "")}

        return collect
