from typing import Annotated

# Import from vendor-specific modules
from tradingagents.dataflows.y_finance import (
    get_YFin_data_online,
    get_stock_stats_indicators_window,
    get_fundamentals as get_yfinance_fundamentals,
    get_balance_sheet as get_yfinance_balance_sheet,
    get_cashflow as get_yfinance_cashflow,
    get_income_statement as get_yfinance_income_statement,
    get_insider_transactions as get_yfinance_insider_transactions,
)
from .yfinance_news import get_news_yfinance, get_global_news_yfinance
from .alpha_vantage import (
    get_stock as get_alpha_vantage_stock,
    get_indicator as get_alpha_vantage_indicator,
    get_fundamentals as get_alpha_vantage_fundamentals,
    get_balance_sheet as get_alpha_vantage_balance_sheet,
    get_cashflow as get_alpha_vantage_cashflow,
    get_income_statement as get_alpha_vantage_income_statement,
    get_insider_transactions as get_alpha_vantage_insider_transactions,
    get_news as get_alpha_vantage_news,
    get_global_news as get_alpha_vantage_global_news,
)
from .alpha_vantage_common import AlphaVantageRateLimitError
from .yfinance_extras import (
    get_earnings_calendar,
    get_earnings_calendar_multi,
    get_trending_stocks,
    get_influencer_mentions,
)
from .reddit_sentiment import get_reddit_sentiment, get_reddit_trending_tickers
from .fear_greed import get_fear_greed
from .sec_edgar import get_cik_for_ticker, get_recent_filings, get_filing_text
from .finnhub_fundamentals import get_analyst_consensus, get_price_targets
from .fundamentals_structured import (
    get_ratios,
    get_income_trend,
    get_balance_sheet_snapshot,
    get_cashflow_health,
    get_earnings_history,
)

# Configuration and routing logic
from tradingagents.dataflows.config import get_config

# Tools organized by category
TOOLS_CATEGORIES = {
    "core_stock_apis": {
        "description": "OHLCV stock price data",
        "tools": [
            "get_stock_data"
        ]
    },
    "technical_indicators": {
        "description": "Technical analysis indicators",
        "tools": [
            "get_indicators"
        ]
    },
    "fundamental_data": {
        "description": "Company fundamentals",
        "tools": [
            "get_fundamentals",
            "get_balance_sheet",
            "get_cashflow",
            "get_income_statement"
        ]
    },
    "news_data": {
        "description": "News, social, and insider data",
        "tools": [
            "get_news",
            "get_global_news",
            "get_insider_transactions",
            "get_earnings_calendar",
            "get_earnings_calendar_multi",
            "get_trending_stocks",
            "get_influencer_mentions",
            "get_reddit_sentiment",
            "get_reddit_trending_tickers",
            "get_fear_greed",
        ]
    },
    "fundamentals_lab": {
        "description": "Structured fundamentals, SEC filings, analyst consensus",
        "tools": [
            "get_ratios",
            "get_income_trend",
            "get_balance_sheet_snapshot",
            "get_cashflow_health",
            "get_earnings_history",
            "get_cik_for_ticker",
            "get_recent_filings",
            "get_filing_text",
            "get_analyst_consensus",
            "get_price_targets",
        ]
    }
}

VENDOR_LIST = [
    "yfinance",
    "alpha_vantage",
]

# Mapping of methods to their vendor-specific implementations
VENDOR_METHODS = {
    # core_stock_apis
    "get_stock_data": {
        "alpha_vantage": get_alpha_vantage_stock,
        "yfinance": get_YFin_data_online,
    },
    # technical_indicators
    "get_indicators": {
        "alpha_vantage": get_alpha_vantage_indicator,
        "yfinance": get_stock_stats_indicators_window,
    },
    # fundamental_data
    "get_fundamentals": {
        "alpha_vantage": get_alpha_vantage_fundamentals,
        "yfinance": get_yfinance_fundamentals,
    },
    "get_balance_sheet": {
        "alpha_vantage": get_alpha_vantage_balance_sheet,
        "yfinance": get_yfinance_balance_sheet,
    },
    "get_cashflow": {
        "alpha_vantage": get_alpha_vantage_cashflow,
        "yfinance": get_yfinance_cashflow,
    },
    "get_income_statement": {
        "alpha_vantage": get_alpha_vantage_income_statement,
        "yfinance": get_yfinance_income_statement,
    },
    # news_data
    "get_news": {
        "alpha_vantage": get_alpha_vantage_news,
        "yfinance": get_news_yfinance,
    },
    "get_global_news": {
        "yfinance": get_global_news_yfinance,
        "alpha_vantage": get_alpha_vantage_global_news,
    },
    "get_insider_transactions": {
        "alpha_vantage": get_alpha_vantage_insider_transactions,
        "yfinance": get_yfinance_insider_transactions,
    },
    # news_data — yfinance-only extras
    "get_earnings_calendar": {
        "yfinance": get_earnings_calendar,
    },
    "get_earnings_calendar_multi": {
        "yfinance": get_earnings_calendar_multi,
    },
    "get_trending_stocks": {
        "yfinance": get_trending_stocks,
    },
    "get_influencer_mentions": {
        "yfinance": get_influencer_mentions,
    },
    # news_data — direct data sources (no vendor abstraction needed)
    "get_reddit_sentiment": {
        "yfinance": get_reddit_sentiment,
    },
    "get_reddit_trending_tickers": {
        "yfinance": get_reddit_trending_tickers,
    },
    "get_fear_greed": {
        "yfinance": get_fear_greed,
    },
    # fundamentals_lab — structured JSON data for the Fundamentals Lab UI
    "get_ratios": {"yfinance": get_ratios},
    "get_income_trend": {"yfinance": get_income_trend},
    "get_balance_sheet_snapshot": {"yfinance": get_balance_sheet_snapshot},
    "get_cashflow_health": {"yfinance": get_cashflow_health},
    "get_earnings_history": {"yfinance": get_earnings_history},
    "get_cik_for_ticker": {"sec_edgar": get_cik_for_ticker},
    "get_recent_filings": {"sec_edgar": get_recent_filings},
    "get_filing_text": {"sec_edgar": get_filing_text},
    "get_analyst_consensus": {"finnhub": get_analyst_consensus},
    "get_price_targets": {"finnhub": get_price_targets},
}

def get_category_for_method(method: str) -> str:
    """Get the category that contains the specified method."""
    for category, info in TOOLS_CATEGORIES.items():
        if method in info["tools"]:
            return category
    raise ValueError(f"Method '{method}' not found in any category")

def get_vendor(category: str, method: str = None) -> str:
    """Get the configured vendor for a data category or specific tool method.
    Tool-level configuration takes precedence over category-level.
    """
    config = get_config()

    # Check tool-level configuration first (if method provided)
    if method:
        tool_vendors = config.get("tool_vendors", {})
        if method in tool_vendors:
            return tool_vendors[method]

    # Fall back to category-level configuration
    return config.get("data_vendors", {}).get(category, "default")

def route_to_vendor(method: str, *args, **kwargs):
    """Route method calls to appropriate vendor implementation with fallback support."""
    from .research_run import current_run
    from functools import partial
    run = current_run.get()
    if run is not None and run.inputs is not None:
        return run.fetch(getattr(run.inputs, "vendor", "nvda_inputs"), method, partial(run.inputs.tool, method), *args, **kwargs)
    category = get_category_for_method(method)
    vendor_config = get_vendor(category, method)
    primary_vendors = [v.strip() for v in vendor_config.split(',')]

    if method not in VENDOR_METHODS:
        raise ValueError(f"Method '{method}' not supported")

    # Build fallback chain: primary vendors first, then remaining available vendors
    all_available_vendors = list(VENDOR_METHODS[method].keys())
    fallback_vendors = primary_vendors.copy()
    for vendor in all_available_vendors:
        if vendor not in fallback_vendors:
            fallback_vendors.append(vendor)

    for vendor in fallback_vendors:
        if vendor not in VENDOR_METHODS[method]:
            continue

        vendor_impl = VENDOR_METHODS[method][vendor]
        impl_func = vendor_impl[0] if isinstance(vendor_impl, list) else vendor_impl

        try:
            if run is not None:
                return run.fetch(vendor, method, impl_func, *args, **kwargs)
            return impl_func(*args, **kwargs)
        except AlphaVantageRateLimitError:
            continue  # Only rate limits trigger fallback

    raise RuntimeError(f"No available vendor for '{method}'")