"""v22.7 read-only evidence review. No scalar average can cancel a blocker."""
from datetime import date, timedelta
from decimal import Decimal
import re

from . import dq_market, dq_prices
from .dq_market import instant
from .price_quality import TOLERANCE, validate_bar

SCHEMA = "tradingagents.dq.v22.7"
REQUIRED = ("revenue", "net_income", "eps", "cash", "debt", "operating_cash_flow", "capex", "fcf")


def _section(name, status, detail, issues):
    return dict(id=name, status=status, detail=detail, issues=list(issues))


def _history(market, dates):
    series = market["series"]
    if not series:
        return [], None, _section("history", "blocked", "No complete history", ["no_history"])
    for name, rows in series.items():
        if name not in ("Yahoo Finance", "Stock Analysis"):
            raise ValueError("Unknown history vendor")
        if [r["date"] for r in rows] != dates:
            raise ValueError("Incomplete or future-dated history")
        for row in rows:
            if row.get("symbol", market["symbol"]) != market["symbol"]:
                raise ValueError("Wrong historical instrument")
            validate_bar(row)
    primary = "Stock Analysis" if "Stock Analysis" in series else "Yahoo Finance"
    # Only the historical close is cross-checked. Today's test covers all four fields.
    mismatches = []
    for group in zip(*series.values()):
        closes = [Decimal(str(x["close"])) for x in group]
        if max(closes)-min(closes) > TOLERANCE:
            mismatches.append("close_disagreement_" + group[0]["date"])
    status = "conflict" if mismatches else "verified" if len(series) >= 2 else "partial"
    issues = mismatches or (["single_history_source"] if len(series) < 2 else [])
    desc = f"{len(dates)} prior sessions · {len(series)} close series · {len(mismatches)} differences over $0.015"
    return series[primary], primary, _section("history", status, desc, issues)


def _actions(market, prior, primary):
    events = market.get("events")
    if events is None or not prior:
        return [], _section("actions", "blocked", "Action coverage unavailable", ["missing_action_feed_or_prices"])
    # Use a single vendor's adjustment series. A second vendor supplies the terms.
    last = next((r for r in market["bars"] if r["source"] == primary), None)
    rows = [{"symbol": market["symbol"], **row} for row in prior]
    if last:
        rows.append(last)
    checks, issues = [], []
    if not last:
        issues.append("missing_target_adjustment")
    for previous, current in zip(rows, rows[1:]):
        day = current["date"]
        if not previous.get("adj_close") or not current.get("adj_close"):
            issues.append("missing_adjustment_" + day)
            continue
        # Unexpected adjustment jumps still receive a check without an event record.
        if day not in events:
            ratio = (current["adj_close"]/previous["adj_close"] - current["close"]/previous["close"])
            if abs(ratio) * 10000 <= dq_prices.ACTION_TOL_BP:
                continue
        result = dq_prices.reconcile_action(previous, current, **events.get(day, dict(kind="none")))
        checks.append(dict(date=day, **result))
        if result["status"] != "verified":
            issues.append(day + " " + ", ".join(result["issues"]))
    unseen = set(events) - {x["date"] for x in checks}
    issues += ["unmatched_event_" + d for d in sorted(unseen)]
    if primary == "Yahoo Finance":
        issues.append("same_source_for_terms_and_prices")
    status = "conflict" if any(c["status"] in ("conflict", "blocked") for c in checks) else (
        "partial" if issues else "verified")
    n = sum(c["status"] == "verified" for c in checks)
    return checks, _section("actions", status, f"{n}/{len(events)} events reconciled · {primary}", issues)


def evaluate(bundle):
    """Recompute from trusted local receipts. Never accept a saved pass flag from the UI."""
    market, sec, media = (bundle[k] for k in ("market", "sec", "media"))
    symbol, day = market["symbol"], market["day"]
    end, collected = instant(market["as_of"]), instant(market["captured_at"])
    dates, close = dq_market.sessions(end)
    if (not re.fullmatch("[A-Z]{1,6}", symbol) or day != dates[-1] or end > collected
            or instant(close) != instant(market["close_at"])
            or any(x["symbol"] != symbol or instant(x["as_of"]) != end for x in (sec, media))):
        raise ValueError("Inconsistent identity, cutoff or exchange session")
    if any(instant(row["published_at"]) > end for key in ("news", "social") for row in media[key]["items"]):
        raise ValueError("Future media evidence")
    if any(instant(f["published_at"]) > end for f in sec["fields"].values() if f.get("value") is not None):
        raise ValueError("Future filing")
    prior, primary, history = _history(market, dates[:-1])
    checks, actions = _actions(market, prior, primary)
    prices = dq_prices.assess(market["bars"], prior, symbol=symbol, day=day, as_of=collected,
                              levels=bundle.get("levels"), position=bundle.get("position"))
    impact, strict = prices["impact"], prices["strict"]
    publishers = len(set(prices.get("families", {}).values()))
    age = (collected-instant(close)).total_seconds()/3600
    desc = f"{publishers} publishers · {age:.1f}h since close · {prices['gate']}"
    if impact.get("available"):
        desc += f" · max OHLC spread USD {impact['max_ohlc_usd']:.4f}"
    price = _section("price", prices["status"], desc, prices["issues"] + list(impact["changed"]))
    missing = [k for k in REQUIRED if sec["fields"].get(k, {}).get("value") is None]
    age_days = sec.get("period_age_days")
    if sec.get("period_end"):
        age_days = (end.astimezone(dq_market.NY).date() - date.fromisoformat(sec["period_end"])).days
        if age_days < 0 or age_days != sec["period_age_days"] or bool(sec.get("stale")) != (age_days > 135):
            raise ValueError("Invalid reporting period age")
    filing = _section("sec", sec["status"], f"{len(REQUIRED)-len(missing)}/{len(REQUIRED)} fields · "
                      f"{sec.get('period_end', 'period unavailable')} · one issuer", sec["issues"])
    if age_days is not None:
        filing["detail"] += f" · {age_days} days old"
    if missing:
        filing["detail"] += " · missing " + ", ".join(missing)
    if (missing or sec.get("stale")) and filing["status"] == "verified":
        filing["status"] = "partial"
    news, social = media["news"], media["social"]
    sentiment = social["sentiment"]
    coverage = _section("news", news["status"],
                        f"{len(news['items'])} headlines · {news['duplicates']} merged · "
                        f"{news['fresh_families_48h']} publisher families in 48h", news["issues"])
    sample = _section("social", social["status"],
                      f"{len(social['items'])} posts · {social['independent_sources']} platforms · "
                      f"{sentiment['sample_size']} labelled authors in 24h · "
                      + ("score withheld" if sentiment["score"] is None else "Stocktwits sample only"),
                      social["issues"])
    sections = [price, history, actions, filing, coverage, sample]
    reasons = [x["id"] + "_" + x["status"] for x in sections if x["status"] != "verified"]
    if not media.get("point_in_time_verified"):
        reasons.append("publication_cutoff_only")
    if sec.get("stale"):
        reasons.append("stale_filing")
    if collected-end > timedelta(hours=24):
        reasons.append("stale_cutoff")
    # Social coverage is optional. A missing or inconsistent core input blocks the research decision.
    hard = (not prices["actionable"] or history["status"] != "verified" or actions["status"] != "verified"
            or sec["status"] in ("blocked", "conflict") or sec.get("stale") or "stale_cutoff" in reasons
            or news["status"] in ("blocked", "conflict"))
    attempts = [{k: a[k] for k in ("source", "status", "reason") if k in a} for a in market["attempts"]]
    calendar = dq_prices._calendar(int(day[:4]))
    expiry = min(instant(calendar.session_close(calendar.next_session(day))),
                 instant(close) + timedelta(hours=36), end + timedelta(hours=24))
    card = dict(expires_at=expiry.isoformat(), schema=SCHEMA, symbol=symbol, day=day, as_of=end.isoformat(), captured_at=collected.isoformat(),
                gate="wait" if hard else "research_only", reasons=reasons, sections=sections, attempts=attempts)
    return dict(card=card, prices=prices, history_source=primary, actions=checks, missing=missing,
                strict_price_verified=strict["verified"], upstream_independence_confirmed=False,
                trade_authorized=False, backtest_eligible=False)


def markdown(result):
    card = result["card"]
    lines = [f"## Data quality · {card['symbol']} · {card['day']}",
             f"**{card['gate']}** · Publication cutoff {card['as_of']} · Market capture {card['captured_at']}",
             "Publisher counts are proxies. No execution or point-in-time backtest clearance."]
    for part in card["sections"]:
        lines.append(f"- **{part['id']}** ({part['status']}) {part['detail']}")
        lines.extend("  - " + s for s in part["issues"])
    lines.append("### Price providers")
    lines.extend(f"- {x['source']} · {x.get('reason', x['status'])}" for x in card["attempts"])
    return "\n\n".join(lines) + "\n"
