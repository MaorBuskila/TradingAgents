"""Build a fictional thesis card from dated entry, claims and approval receipts."""
import argparse
from hashlib import sha256
import json
from pathlib import Path
import re

from scripts.research_audit_v229 import at, keyed


ALLOWED = {
    None: {"draft"},
    "draft": {"correction", "approval", "rejection"},
    "correction": {"correction", "approval", "rejection"},
    "approval": {"draft", "correction"},
    "rejection": {"draft"},
}
CLAIM_KINDS = {"fact", "estimate", "hypothesis"}


def digest(value):
    return sha256(json.dumps(value, sort_keys=True, separators=(",", ":"), allow_nan=False).encode()).hexdigest()


def fraction(value, field):
    if type(value) not in (int, float) or not 0 <= value <= 1:
        raise ValueError(f"{field} must be a fraction between zero and one")
    return value


def timeline(entry, versions, cutoff):
    if (entry["basis"] != "original_entry_note" or entry["author_role"] != "fictional_owner"
            or not entry["author"] or not entry["rationale"] or entry["signal"] != "technical"
            or not at(entry["at"]) <= at(entry["captured_at"]) <= cutoff):
        raise ValueError("Original rationale requires a dated entry note from the fictional owner")
    history, prior, active = [], None, None
    for position, version in enumerate(versions, 1):
        state, previous_state = version["state"], prior["state"] if prior else None
        authored, observed = at(version["at"]), at(version["captured_at"])
        if (version["version"] != position or version["parent"] != (position-1 or None)
                or version["symbol"] != entry["symbol"] or state not in ALLOWED[previous_state]
                or not version["author"] or not version["text"] or not version["change"]
                or not at(entry["at"]) < authored <= observed
                or (prior and authored <= at(prior["captured_at"]))):
            raise ValueError("Thesis history does not form an ordered, attributable immutable chain")
        if state in ("approval", "rejection"):
            if version["author_role"] != "fictional_owner" or version["text"] != prior["text"]:
                raise ValueError("Only the fictional owner may approve or reject the preceding text")
            if state == "approval":
                effective = at(version["effective_at"])
                if effective < observed:
                    raise ValueError("Approval cannot be effective before it was recorded")
                if effective <= cutoff:
                    active = version
        elif version["author_role"] not in ("fictional_owner", "fictional_agent"):
            raise ValueError("Unsupported thesis editor")
        if observed <= cutoff:
            history.append(dict(version, record_sha256=digest(version), preceding_record_sha256=digest(prior) if prior else None))
        prior = version
    return history, active


def claim_records(rows, symbol, as_of, visible_versions):
    records = {}
    for (identifier,), claim in keyed(rows, ("id",)).items():
        required = ("basis", "unit", "period", "horizon", "counterargument", "retest_event", "section", "source",
                    "author", "issuer", "domain")
        if (claim["kind"] not in CLAIM_KINDS or any(not claim[key] for key in required)
                or claim["issuer"] != symbol or not isinstance(claim["missing_evidence"], list)
                or not isinstance(claim["counterevidence"], list) or claim["value"] is None):
            raise ValueError("Thesis claim has missing scope, provenance or counterargument")
        authored = at(claim["at"])
        published, last_updated, captured = [at(claim[key]) for key in ("published_at", "updated_at", "captured_at")]
        if not published <= last_updated <= captured <= authored or at(claim["retest_at"]) <= authored:
            raise ValueError("Claim, source and retest dates are inconsistent")
        if claim["thesis_version"] in visible_versions and authored <= as_of:
            version = visible_versions[claim["thesis_version"]]
            if claim["horizon"] != version["horizon"] or authored < at(version["captured_at"]):
                raise ValueError("Claim horizon or authored date differs from its thesis version")
            records[identifier] = dict(claim, record_sha256=digest(claim), current=at(claim["retest_at"]) > as_of)
    for identifier, claim in records.items():
        if identifier in claim["counterevidence"] or any(counter not in records for counter in claim["counterevidence"]):
            raise ValueError("Thesis claim counterevidence has an unsupported reference")
    return records


def passes(gate, records):
    claim = records.get(gate["claim"])
    if (claim is None or claim["missing_evidence"] or claim["horizon"] != gate["horizon"]
            or claim["basis"] != gate["basis"] or claim["unit"] != gate["unit"]):
        return None
    test = gate["test"]
    if test == "at_least" and type(claim["value"]) in (int, float) and type(gate["value"]) in (int, float):
        return claim["value"] >= gate["value"]
    if test == "equals":
        if isinstance(claim["value"], bool) != isinstance(gate["value"], bool):
            raise ValueError("Boolean claims cannot be matched to numeric gate values")
        return claim["value"] == gate["value"]
    raise ValueError("Invalid thesis evidence gate test")


def assess(case, active, records, cutoff):
    conditions = case["conditions"]
    if set(conditions) != {"required", "alternative", "stop"} or any(not group for group in conditions.values()):
        raise ValueError("Specify required, alternative and stop gates separately")
    eligible = {key: claim for key, claim in records.items() if active and claim["thesis_version"] == active["version"]
                and claim["current"] and case["horizon"] == active["horizon"]}
    outcomes = {group: [dict(gate, passed=passes(gate, eligible)) for gate in gates] for group, gates in conditions.items()}
    exposure = case["exposure"]
    if not exposure["source"] or at(exposure["at"]) > cutoff or exposure["verified"] is not True:
        raise ValueError("Exposure requires an eligible verified valuation")
    desired = fraction(case["desired_change"], "proposed change")
    before = {key: fraction(exposure[key], key) for key in ("company", "sector", "cash")}
    limits = {key: fraction(case["limits"][key], key) for key in ("company_max", "sector_max", "cash_min")}
    after = dict(company=before["company"] + desired, sector=before["sector"] + desired, cash=before["cash"] - desired)
    breaches = [key for key in ("company", "sector") if after[key] > limits[f"{key}_max"]]
    if after["cash"] < limits["cash_min"]:
        breaches.append("cash")
    missing = sorted({gate["claim"] for gates in outcomes.values() for gate in gates if gate["passed"] is None})
    unsupported = [g["claim"] for g in outcomes["required"] if g["passed"] is False]
    substantive = any(g["passed"] is True and eligible[g["claim"]]["domain"] != "price" for g in outcomes["required"])
    challenge, route = None, "ordinary_review"
    dispute = case.get("dispute")
    unresolved = False
    if missing:
        route = "request_evidence"
    elif dispute:
        refs = dispute["refs"]
        if len(refs) != 2 or len(set(refs)) != 2 or not set(refs) <= eligible.keys() or not dispute["question"]:
            raise ValueError("Dispute needs two known distinct claim references and one question")
        resolution = dispute.get("resolution")
        resolved = bool(resolution and all(ref in eligible for ref in resolution["refs"]) and resolution["refs"]
                        and resolution["text"] and at(resolution["at"]) <= cutoff)
        unresolved = not resolved
        if unresolved and dispute.get("material") is True and dispute.get("can_change_decision") is True:
            route = "bounded_challenge"
            challenge = dict(question=dispute["question"], refs=refs, max_rounds=1,
                             stop_condition="Wait if the conflicting claims are not reconciled by eligible evidence")
    reasons = []
    if active is None:
        reasons.append("no effective owner-approved thesis")
    elif case["horizon"] != active["horizon"]:
        reasons.append("review horizon does not match the approved thesis")
    if missing:
        reasons.append("factual evidence required")
    if unsupported or not substantive:
        reasons.append("substantive required conditions not met")
    if not any(gate["passed"] is True for gate in outcomes["alternative"]):
        reasons.append("no supported alternative condition")
    if any(gate["passed"] is True for gate in outcomes["stop"]):
        reasons.append("stop condition triggered")
    if breaches:
        reasons.append("proposal breaches exposure or cash limits")
    if unresolved:
        reasons.append("conflict remains unresolved")
    return dict(decision="Wait" if reasons else "Ready for fictional owner review", reasons=reasons,
                routing=route, challenge=challenge, missing=missing, conditions=outcomes, exposure=dict(before=before,
                proposed=after, limits=limits, breaches=breaches), proposed_weight_change=desired, weight_applied=False)


def review(data):
    entry = data["entry"]
    if data.get("synthetic") is not True or not re.fullmatch(r"LAB\d+", entry["symbol"]):
        raise ValueError("This thesis review accepts fictional cases only")
    cases = []
    for (name,), case in keyed(data["reviews"], ("id",)).items():
        cutoff = at(case["as_of"])
        versions, active = timeline(entry, data["versions"], cutoff)
        visible = {row["version"]: row for row in versions}
        claims = claim_records(data["claims"], entry["symbol"], cutoff, visible)
        result = assess(case, active, claims, cutoff)
        cases.append(dict(id=name, as_of=case["as_of"], thesis_versions=versions,
                          effective_approval=active["version"] if active else None, claims=list(claims.values()), **result))
    labels = [["כרטיס תזה מדומה", f"{entry['symbol']} · כניסה טכנית · אופק נוכחי ארוך"],
              ["סקירות תזה מדומות", str(len(cases))], ["הכרעות בהמתנה", str(sum(r["decision"] == "Wait" for r in cases))],
              ["משקל שהוחל בפועל", "0"]]
    for row in cases:
        context = "תזה טרם אושרה" if row["effective_approval"] is None else f"גרסת תזה בתוקף {row['effective_approval']}"
        if row["challenge"]:
            context += " · סתירה מהותית הועברה לבירור מוגבל"
        if row["decision"] == "Wait":
            context += " · בהמתנה"
        labels.append([f"{row['as_of'][:10]} · סקירת תזה מדומה", context])
    return dict(synthetic=True, original_entry=dict(entry, sha256=digest(entry)), current_horizon=data["current_horizon"],
                cases=cases, dashboard_rows=labels)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", type=Path)
    parser.add_argument("out", type=Path)
    args = parser.parse_args()
    result = review(json.loads(args.input.read_text(encoding="utf-8")))
    with args.out.open("x", encoding="utf-8") as handle:
        json.dump(result, handle, indent=2, allow_nan=False)
        handle.write("\n")
    print(f"Reviewed {len(result['cases'])} fictional thesis decisions.")


if __name__ == "__main__":
    main()
