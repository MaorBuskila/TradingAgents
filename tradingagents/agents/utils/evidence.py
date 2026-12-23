"""Audit each role against its actual inputs, before publishing a decision."""
import re

from tradingagents.dataflows.research_run import current_run
from .rating import parse_rating

_REF = re.compile(r"\[(E[0-9]+)\]")
_INSTRUCTION = (
    "\nCite at least one successful [E#] supplied in your input. Preserve evidence IDs. "
    "Mention blocked or failed sources only as gaps. Never invent a reference."
)


def references(value):
    return set(_REF.findall(str(value)))


def _target_price(record, run):
    args = record.get("args", [])
    kwargs = record.get("kwargs", {})
    symbol = args[0] if args else kwargs.get("symbol")
    end = args[2] if len(args) > 2 else kwargs.get("end_date")
    return (record.get("tool") == "get_stock_data" and end == run.day
            and str(symbol).upper() == str(run.symbol).upper())


def audit(role, available, output):
    run = current_run.get()
    if run is None:
        return output
    cited = references(output)
    visible = set(available) & run.evidence.keys()
    usable = {ref for ref in visible if run.evidence[ref].get("status") == "ok"}
    reasons = []
    if cited - visible:
        reasons.append("out_of_scope")
    if not cited & usable:
        reasons.append("no_supported_citation")
    if role == "market" and not any(
        _target_price(run.evidence[ref], run) for ref in cited & usable
    ):
        reasons.append("missing_price")
    item = dict(role=role, visible=sorted(visible), cited=sorted(cited),
                unsupported=sorted(cited - visible), usable=sorted(usable), reasons=reasons)
    with run._lock:
        run.audit.append(item)
    if reasons:
        # Never launder an invalid reference through a subsequent prompt.
        return f"Evidence unavailable for {role} ({', '.join(reasons)})."
    return output


def instruct(prompt):
    run = current_run.get()
    if run is None:
        return prompt
    gaps = [item["role"] for item in run.audit if item["reasons"]]
    note = _INSTRUCTION + getattr(run.inputs, "quality_note", "")
    unavailable = sorted(ref for ref in references(prompt)
                         if run.evidence.get(ref, {}).get("status") != "ok")
    if unavailable:
        note += "\nUnavailable sources (gaps only): " + ", ".join(unavailable)
    if gaps:
        note += "\nUnresolved evidence gaps: " + ", ".join(dict.fromkeys(gaps))
    if isinstance(prompt, str):
        return prompt + note
    return [*prompt[:-1], {**prompt[-1], "content": prompt[-1]["content"] + note}]


def checked_argument(llm, role, prompt):
    prompt = instruct(prompt)
    return audit(role, references(prompt), llm.invoke(prompt).content)


def price_issue(check, symbol, day):
    """Accept a caller's reconciliation only for this instrument and session."""
    if check.get("symbol") != symbol or check.get("day") != day:
        return "price_unverified"
    if check.get("verified") is False:
        return "price_conflict"
    sources = check.get("sources")
    if (check.get("verified") is not True or not isinstance(sources, list)
            or len({s.strip().casefold() for s in sources if isinstance(s, str) and s.strip()}) < 2):
        return "price_unverified"
    return None


def guarded_manager(manager, selected):
    def decide(state):
        result = manager(state)
        run = current_run.get()
        if run is None:
            return result
        issues = set(getattr(run.inputs, "wait_reasons", ()))
        for entry in run.audit:
            issues.update(f"{entry['role']}:{reason}" for reason in entry["reasons"])
        required = set(selected) | {"Bull", "Bear", "Research Manager", "Trader",
                                    "Aggressive", "Conservative", "Neutral", "Portfolio Manager"}
        seen = {entry["role"] for entry in run.audit}
        issues.update(f"{role}:missing_audit" for role in required - seen)
        if "market" in selected:
            reason = price_issue(run.price_check, state["company_of_interest"], run.day)
            if reason:
                issues.add(reason)
        if parse_rating(result.get("final_trade_decision")) == "Wait":
            issues.add("no_explicit_rating")
        if issues:
            run.wait_reasons = sorted(issues)
            text = "Rating: Wait\n" + "\n".join(run.wait_reasons)
            result["final_trade_decision"] = text
            result["risk_debate_state"] = dict(
                result.get("risk_debate_state", state["risk_debate_state"]), judge_decision=text
            )
        return result
    return decide
