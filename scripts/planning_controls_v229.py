"""Replay fictional planning controls from a versioned, offline fixture."""
import argparse
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
from decimal import Decimal, ROUND_HALF_UP
from hashlib import sha256
import json
from pathlib import Path

from compare_v21 import require

CENT = Decimal(".01")
BPS = Decimal("10000")


def amount(value, *, positive=False):
    require(type(value) in (int, float), "Expected numeric amount")
    out = Decimal(str(value))
    require(out.is_finite() and (out > 0 if positive else out >= 0), "Invalid amount")
    return out


def stamp(value):
    when = datetime.fromisoformat(value.replace("Z", "+00:00"))
    require(when.tzinfo is not None, "Timestamp needs time zone")
    return when


def money(value):
    return float(value.quantize(CENT, rounding=ROUND_HALF_UP))


def reserve(case):
    now = stamp(case["as_of"])
    accessible = amount(case["available_ils"]) - amount(case["protected_ils"])
    require(accessible >= 0, "Protected reserve exceeds available balance")
    events = sorted(case["flows"], key=lambda item: (stamp(item["at"]), item["order"]))
    dates = {(stamp(row["at"]), row["order"]) for row in events}
    require(len(dates) == len(events) and all(type(row["order"]) is int for row in events),
            "Ambiguous same-time cash-flow priority")
    savings, liabilities, peak, history = Decimal(0), Decimal(0), Decimal(0), []
    ids = set()
    for event in events:
        require(event["id"] not in ids and stamp(event["at"]) >= now, "Repeated or past cash-flow item")
        ids.add(event["id"])
        kind = event["kind"]
        cost = amount(event["amount_ils"], positive=True)
        index = amount(event.get("index_bps", 0))
        if kind == "saving":
            require(index == 0, "Savings cannot be liability-indexed")
            savings += cost
        else:
            require(kind in ("payment", "expense"), "Unsupported cash-flow type")
            liabilities += (cost * (1 + index / BPS)).quantize(CENT, rounding=ROUND_HALF_UP)
        needed = max(Decimal(0), liabilities - savings)
        peak = max(peak, needed)
        history.append(dict(id=event["id"], at=event["at"], priority=event["order"], kind=kind,
                            cumulative_savings=money(savings), cumulative_liability=money(liabilities),
                            need_from_today=money(needed), running_gap=money(max(Decimal(0), needed-accessible))))
    return dict(required_today_ils=money(peak), free_ils=money(max(Decimal(0), accessible-peak)),
                gap_ils=money(max(Decimal(0), peak-accessible)), accessible_ils=money(accessible), timeline=history)


def _weights(weights):
    result = {key: amount(value, positive=True) for key, value in weights.items()}
    require(sum(result.values()) == 1, "Unreconciled underlying fund exposure")
    return result


def _exposure(positions, sectors):
    direct, indirect = defaultdict(Decimal), defaultdict(Decimal)
    for row in positions:
        size = amount(row["amount_ils"])
        if row["kind"] == "stock":
            direct[row["ticker"]] += size
        else:
            require(row["kind"] == "fund", "Unsupported exposure instrument")
            for ticker, weight in _weights(row["holdings"]).items():
                indirect[ticker] += size*weight
    combined = {key: direct[key]+indirect[key] for key in direct.keys() | indirect.keys()}
    require(combined.keys() <= sectors.keys(), "Unknown sector for underlying holding")
    totals = defaultdict(Decimal)
    for key, size in combined.items():
        totals[sectors[key]] += size
    return direct, indirect, combined, totals


def allocations(case):
    cutoff = stamp(case["as_of"])
    cash, protected = amount(case["cash_ils"]), amount(case["reserve_ils"])
    budget = min(max(Decimal(0), cash-protected), amount(case["monthly_budget_ils"]))
    nav = cash + sum(amount(row["amount_ils"]) for row in case["positions"])
    require(nav > 0, "Empty portfolio")
    sectors = case["sectors"]
    old_direct, old_fund, old_company, old_sector = _exposure(case["positions"], sectors)
    rows = []
    ids = set()
    for option in case["options"]:
        require(option["id"] not in ids, "Repeated alternative")
        ids.add(option["id"])
        verified = stamp(option["verified_at"])
        confidence = amount(option["confidence"])
        require(confidence <= 1 and option["kind"] in {"index", "underweight", "existing", "new"},
                "Invalid alternative definition")
        fee = (amount(option["fixed_fee_ils"]) + budget*amount(option["fee_bps"])/BPS).quantize(CENT)
        spend = max(Decimal(0), budget-fee)
        original = option["instrument"]
        direct, fund, company, by_sector = _exposure(
            [*case["positions"], dict(original, amount_ils=money(spend))], sectors)
        blocked = []
        if verified > cutoff or cutoff-verified > timedelta(days=case["max_age_days"]) or confidence < Decimal(".6"):
            blocked.append("coverage_or_confidence")
        if budget <= fee or cash-budget < protected:
            blocked.append("cash_or_reserve")
        # Fee and spend make up the available allocation. Changes to NAV
        # come solely from the fee in this static illustration.
        after = nav-fee if spend else nav
        if any(size/after > amount(case["max_company_weight"]) for size in company.values()):
            blocked.append("company_cap")
        if any(size/after > amount(case["max_sector_weight"]) for size in by_sector.values()):
            blocked.append("sector_cap")
        coverage_score = confidence*10
        group_score = Decimal({"index": 4, "underweight": 3, "existing": 2, "new": 1}[option["kind"]])
        target_gap = amount(option["target_gap_pp"])
        ticker = original.get("ticker")
        before = old_company.get(ticker, Decimal(0))
        penalty = 100 * before/nav
        score = coverage_score + group_score + target_gap - penalty
        rows.append(dict(option=option["id"], option_kind=option["kind"], status="blocked" if blocked else "eligible",
                         blockers=blocked, verified_at=option["verified_at"], confidence=float(confidence),
                         score=float(score), components=dict(coverage=float(coverage_score), category=float(group_score),
                                                            target_gap_pp=float(target_gap), concentration_penalty=float(penalty)),
                         monthly_budget_ils=money(budget), proposed_spend_ils=money(spend), proposed_fee_ils=money(fee),
                         post_trade_cash_ils=money(cash-budget if spend else cash), protected_ils=money(protected),
                         direct_changes={key: money(direct[key]-old_direct[key]) for key in company
                                         if direct[key] != old_direct[key]},
                         fund_changes={key: money(fund[key]-old_fund[key]) for key in company
                                       if fund[key] != old_fund[key]},
                         sector_weight_before={key: float(size/nav) for key, size in old_sector.items()},
                         sector_weight_after={key: float(size/after) for key, size in by_sector.items()},
                         company_weight_after={key: float(size/after) for key, size in company.items()}))
    rows.sort(key=lambda row: (row["status"] != "eligible", -row["score"], row["option"]))
    valid = [row["option"] for row in rows if row["status"] == "eligible"]
    return dict(proposed=valid[0] if valid else None, alternative=valid[1] if len(valid)>1 else None,
                remaining_cash_ils=money(cash-budget if valid else cash), rows=rows)


def journal(entries, decisions):
    ledger, visible, by_id = [], [], {}
    last = None
    for item in entries:
        recorded = stamp(item["recorded_at"])
        published = stamp(item["published_at"])
        require((last is None or last <= recorded) and published <= recorded and item["id"] not in by_id,
                "Invalid chronology or repeated journal entry")
        last = recorded
        require(item["type"] in ("observation", "correction") and item["polarity"] in ("support", "counter"),
                "Invalid journal evidence")
        original = item.get("corrects")
        if item["type"] == "correction":
            require(original in by_id and by_id[original]["topic"] == item["topic"], "Correction target missing or mismatched")
        else:
            require(original is None, "Only a correction can replace an interpretation")
        require(item["family"].strip() and item["event_id"].strip(), "Missing evidence provenance")
        by_id[item["id"]] = item
        ledger.append(item)
    ids = set()
    for decision in decisions:
        require(decision["id"] not in ids and len(set(decision["alternatives"])) >= 2, "Invalid decision entry")
        ids.add(decision["id"])
        cutoff = stamp(decision["cutoff"])
        eligible = [item for item in ledger if item["topic"] == decision["topic"] and
                    stamp(item["recorded_at"]) <= cutoff]
        superseded = {row["corrects"] for row in eligible if row["type"] == "correction"}
        retained = [row for row in eligible if row["id"] not in superseded]
        grouped = {(row["family"], row["event_id"], row["polarity"]):row for row in retained}
        repeats = {event_id for _, event_id, polarity in grouped if polarity == "support"}
        counters = {event_id for _, event_id, polarity in grouped if polarity == "counter"}
        visible.append(dict(decision=decision["id"], alternatives=decision["alternatives"],
                            known=[r["id"] for r in grouped.values()], counterevidence=len(counters),
                            repeated_observations=len(repeats), recommend_pattern_review=len(repeats) >= 2,
                            bias_attributed=False))
    return dict(entries=ledger, decisions=visible)


def triage(case):
    cutoff = stamp(case["cutoff"])
    require(type(case["investigation_cap"]) is int and 0 <= case["investigation_cap"] <= 20,
            "Invalid investigation budget")
    rows = []
    unique_ids = set()
    for candidate in case["candidates"]:
        require(candidate["id"] not in unique_ids, "Repeated candidate")
        unique_ids.add(candidate["id"])
        reasons, seen_family, seen_content = [], set(), set()
        data = []
        for item in sorted(candidate["receipts"], key=lambda r: stamp(r["recorded_at"])):
            published, received = stamp(item["published_at"]), stamp(item["recorded_at"])
            require(published <= received and item["fingerprint"].strip() and item["family"].strip(),
                    "Invalid receipt provenance")
            if received > cutoff or cutoff-published > timedelta(days=case["max_age_days"]):
                continue
            if item["family"] in seen_family or item["fingerprint"] in seen_content:
                continue
            seen_family.add(item["family"])
            seen_content.add(item["fingerprint"])
            data.append(item)
        coverage = len(data)
        if coverage < case["min_families"] or any(r.get("coverage") != "complete" for r in data):
            reasons.append("stale_or_partial_coverage")
        materiality = amount(candidate["materiality_pp"])
        overlap = amount(candidate["fund_overlap"])
        require(overlap <= 1, "Invalid fund overlap")
        if materiality < amount(case["min_materiality_pp"]):
            reasons.append("below_materiality")
        if candidate["horizon"] != case["horizon"]:
            reasons.append("different_horizon")
        score = materiality * (1-overlap) * coverage
        rows.append(dict(candidate=candidate["id"], score=float(score), coverage=coverage, reasons=reasons,
                         skipped_or_duplicate_receipts=len(candidate["receipts"])-coverage))
    rows.sort(key=lambda row: (bool(row["reasons"]), -row["score"], row["candidate"]))
    return dict(investigate=[row["candidate"] for row in rows if not row["reasons"]][:case["investigation_cap"]],
                budget=case["investigation_cap"], rows=rows)


def paper_eligibility(entries):
    frozen, decisions, attempts = {}, {}, []
    for entry in entries:
        code = entry["version"]
        created, start, end = [stamp(entry[key]).astimezone(timezone.utc)
                               for key in ("recorded_at", "window_start", "window_end")]
        require(code.strip() and start < end, "Invalid simulation version or window")
        assumptions = entry["assumptions"]
        require(isinstance(assumptions, dict) and
                isinstance(assumptions.get("benchmark"), str) and assumptions["benchmark"].strip() and
                "cost_bps" in assumptions and "data_start" in assumptions and "data_through" in assumptions,
                "Missing frozen benchmark, costs or data window")
        require(amount(assumptions["cost_bps"]) < BPS, "Invalid frozen cost")
        data_start = stamp(assumptions["data_start"]).astimezone(timezone.utc)
        data_through = stamp(assumptions["data_through"]).astimezone(timezone.utc)
        require(data_start < data_through <= created, "Frozen input window is unavailable")
        frozen_input = dict(assumptions, data_start=data_start.isoformat(), data_through=data_through.isoformat())
        digest = sha256(json.dumps(frozen_input, sort_keys=True, separators=(",", ":"),
                                   allow_nan=False).encode()).hexdigest()
        key = (code, start.isoformat(), end.isoformat(), digest)
        prior = decisions.get(key)
        result_at = stamp(entry["first_result_at"]) if entry.get("first_result_at") else None
        frozen_record = dict(entry, assumptions=frozen_input, recorded_at=created.isoformat(),
                             window_start=start.isoformat(), window_end=end.isoformat(),
                             first_result_at=result_at.astimezone(timezone.utc).isoformat() if result_at else None)
        if prior is not None:
            reason = "duplicate" if prior["record"] == frozen_record else "conflicting_rewrite"
        elif code in frozen and frozen[code] != digest:
            reason = "version_input_changed"
        else:
            frozen.setdefault(code, digest)
            if created >= start or (result_at and created >= result_at):
                reason = "late_decision"
            elif entry.get("validation") != "complete":
                reason = "missing_validation"
            elif entry.get("breaches"):
                reason = "risk_breach"
            elif entry.get("unseen_check_passed") is not True:
                reason = "entry_test_failed"
            else:
                reason = "eligible_simulation"
            decisions[key] = dict(key=key, status=reason, record=frozen_record)
        attempts.append(dict(key=key, status=reason))
    return dict(ledger=list(decisions.values()), attempts=attempts, counts=Counter(row["status"] for row in attempts),
                paper_opened=False, trade_authorized=False)


def run(case):
    require(case["schema"] == "fictional-planning-controls-v1" and case["synthetic"] is True,
            "Expected fixed fictional planning fixture")
    reserves = {key: reserve(value) for key, value in case["reserve"].items()}
    proposals = {key: allocations(value) for key, value in case["allocation"].items()}
    diary = journal(case["journal"]["entries"], case["journal"]["decisions"])
    leads = triage(case["triage"])
    paper = paper_eligibility(case["paper"])
    return dict(schema=case["schema"], synthetic=True, fictional_thresholds=True,
                reserves=reserves, allocation=proposals,
                journal=diary, triage=leads, paper=paper, trade_authorized=False,
                dashboard_rows=[
                    ["רזרבה נדרשת · תרחיש בסיס מדומה", f"{reserves['base']['required_today_ils']:,.0f} ₪"],
                    ["יתרה פנויה · תרחיש בסיס מדומה", f"{reserves['base']['free_ils']:,.0f} ₪"],
                    ["הקדמת תשלום · מחסור מדומה", f"{reserves['early']['gap_ils']:,.0f} ₪"],
                    ["תרחישי הקצאה", str(len(proposals))],
                    ["החלטות ביומן מדומה", str(len(diary["decisions"]))],
                    ["מועמדים לבדיקה", str(len(leads["investigate"]))],
                    ["בדיקות רישומי תיק מדומה", str(len(paper["attempts"]))],
                ])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("fixture", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    raw = args.fixture.read_bytes()
    result = run(json.loads(raw))
    result["fixture_sha256"] = sha256(raw).hexdigest()
    args.output.mkdir(mode=0o700, parents=True, exist_ok=False)
    (args.output / "summary.json").write_text(json.dumps(result, indent=2, ensure_ascii=False,
                                                         allow_nan=False, sort_keys=True)+"\n", encoding="utf-8")


if __name__ == "__main__":
    main()
