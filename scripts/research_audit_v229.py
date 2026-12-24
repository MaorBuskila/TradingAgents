"""Audit deterministic fictional research evaluations and simulate notification delivery offline."""
import argparse
from collections import defaultdict
from datetime import datetime
from hashlib import sha256
import json
from math import isfinite
from pathlib import Path
from statistics import correlation, median
from time import perf_counter


APPROACHES = ("baseline", "filing_comparison", "thesis_challenge")
LISTINGS = ("LAB1", "LAB2", "LAB3", "LAB4")
WINDOWS = {"2025-03-31T20:00:00Z": ("2025-04-01T13:30:00Z", "2025-04-07T20:00:00Z"),
           "2025-09-30T20:00:00Z": ("2025-10-01T13:30:00Z", "2025-10-07T20:00:00Z")}
SCOPE = ("listing", "event", "period", "basis", "horizon_start", "horizon_end")
REQUEST_SCOPE = ("provider", "listing", "period", "basis")
NOTIFICATIONS = {"morning_brief", "weekly_opportunities", "monthly_cash_plan", "monthly_performance",
                 "periodic_agent_review", "immediate_holding_risk"}
USAGE_UNKNOWN = dict(provider=None, model=None, billed_input_tokens=None, billed_output_tokens=None,
                     provider_latency=None, cost_usd=None)


def at(value):
    stamp = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if stamp.utcoffset() is None:
        raise ValueError("Time zone required")
    return stamp


def digest(value):
    return sha256(json.dumps(value, sort_keys=True, separators=(",", ":"), allow_nan=False).encode()).hexdigest()


def scope(row, keys):
    return tuple(row[key] for key in keys)


def keyed(rows, keys):
    table = {}
    for row in rows:
        key = scope(row, keys)
        if key in table or not all(key):
            raise ValueError("Duplicate or incomplete record identity")
        table[key] = row
    return table


class Evidence:
    def __init__(self, rows):
        self.rows = {}
        self.references = {}
        for (identifier, version), row in keyed(rows, ("id", "version")).items():
            if (at(row["published_at"]) > at(row["ingested_at"]) or not row["publisher"] or not row["url"]
                    or not row["section"] or row["status"] not in ("ok", "provider_failure", "withdrawn", "conflict")):
                raise ValueError("Invalid evidence provenance")
            receipt = json.loads(json.dumps(row, allow_nan=False))
            ref = f"{identifier}@{version}"
            if ref in self.references:
                raise ValueError("Ambiguous evidence reference")
            self.references[ref] = dict(receipt, ref=ref, sha256=digest(receipt))
            self.rows.setdefault(scope(row, REQUEST_SCOPE), []).append(self.references[ref])
        for records in self.rows.values():
            if len({r["publisher"] for r in records}) != 1:
                raise ValueError("Providers that share a request key must identify one publisher")
            for revisions in {r["id"] for r in records}:
                chain = sorted((r for r in records if r["id"] == revisions), key=lambda r: at(r["ingested_at"]))
                if any(type(r["version"]) is not int or r["version"] != i or (i > 1 and (
                        at(r["ingested_at"]) <= at(chain[i-2]["ingested_at"])
                        or at(r["published_at"]) < at(chain[i-2]["published_at"])))
                       for i, r in enumerate(chain, 1)):
                    raise ValueError("Invalid immutable evidence revision sequence")

    def get(self, request_key, cutoff):
        records = self.rows.get(request_key, [])
        available = [r for r in records if at(r["published_at"]) <= cutoff and at(r["ingested_at"]) <= cutoff]
        if not available:
            if not records:
                status = "missing"
            elif all(at(r["published_at"]) > cutoff for r in records):
                status = "not_published"
            else:
                status = "not_ingested"
            return dict(status=status, record=None)
        latest = max(available, key=lambda r: at(r["ingested_at"]))
        versions = {r["id"] for r in available if r["ingested_at"] == latest["ingested_at"]}
        if len(versions) != 1:
            return dict(status="conflict", record=None)
        return dict(status=latest["status"], record=latest)


class Evaluation:
    def __init__(self, run, case, strategy, evidence):
        self.case, self.strategy, self.evidence = case, strategy, evidence
        self.cutoff = at(case["cutoff"])
        self.cache, self.steps, self.claims, self.alerts = {}, [], [], []
        self.key = (run, case["listing"], strategy, case["horizon_end"])

    def request(self, provider, period):
        request = (provider, self.case["listing"], period, self.case["basis"])
        key = (*self.key, *request, self.case["cutoff"])
        if key in self.cache:
            return self.cache[key]
        if len(self.steps) == 4:
            return dict(status="budget_exhausted", record=None)
        packet = self.evidence.get(request, self.cutoff)
        self.cache[key] = packet
        self.steps.append(dict(key=key, status=packet["status"], ref=packet["record"]["ref"] if packet["record"] else None))
        return packet

    def claim(self, category, field, value, refs, formula=None):
        usable = {packet["record"]["ref"]: packet["record"] for packet in self.cache.values()
                  if packet["status"] == "ok"}
        records = [usable[ref] for ref in refs if ref in usable]
        if len(records) != len(refs) or not refs or len(set(refs)) != len(refs):
            supported = False
        elif formula == "current minus prior":
            supported = (len(records) == 2 and records[0]["period"] != records[1]["period"]
                         and all(field in row["values"] for row in records)
                         and value == records[0]["values"][field] - records[1]["values"][field])
        else:
            supported = all(row["values"].get(field) == value for row in records)
        self.claims.append(dict(category=category, field=field, value=value, refs=refs,
                                formula=formula, supported=supported,
                                distinct_publishers=len({row["publisher"] for row in records})))
        return supported

    def summary(self, decision):
        if not self.steps or any(row["supported"] is False for row in self.claims):
            decision = "Wait"
        self.steps.append(dict(status="summary", missing=[step["status"] for step in self.steps if step["status"] != "ok"]))
        return dict(key=self.key, decision=decision, claims=self.claims, alerts=self.alerts,
                    case=self.case, steps=self.steps, budget=5, summary_reserved=1, usage=dict(USAGE_UNKNOWN))


def value(packet, field):
    if packet["status"] != "ok":
        return None
    return packet["record"]["values"].get(field)


def evaluate(run, case, strategy, evidence):
    start = perf_counter()
    task = Evaluation(run, case, strategy, evidence)
    current = task.request("filing", case["period"])
    headline = task.request("brief", case["period"])
    task.request("filing", case["period"])
    margin = value(current, "margin")
    flagged = value(headline, "possible_change")
    if margin is not None:
        task.claim("fact", "margin", margin, [current["record"]["ref"]])
    if flagged is not None:
        task.claim("estimate", "possible_change", flagged, [headline["record"]["ref"]])
    decision = "Hold" if margin is not None else "Wait"
    if strategy == "baseline" and flagged is True and margin is not None:
        task.alerts.append("margin_dislocation")
        decision = "Review"
    if strategy != "baseline":
        prior = task.request("filing", case["previous_period"])
        before = value(prior, "margin")
        if before is None or margin is None:
            decision = "Wait"
        else:
            delta = margin - before
            task.claim("fact", "margin", delta, [current["record"]["ref"], prior["record"]["ref"]], "current minus prior")
            if abs(delta) >= case["material_change_threshold"]:
                task.alerts.append("margin_dislocation")
                decision = "Review"
    if strategy == "thesis_challenge":
        challenge = task.request("challenge", case["period"])
        failed = value(challenge, "counterexample")
        if failed is not None:
            if current["record"] and challenge["record"]["publisher"] == current["record"]["publisher"]:
                raise ValueError("Challenge must preserve an independent publisher")
            task.claim("hypothesis", "counterexample", failed, [challenge["record"]["ref"]])
            if failed:
                task.alerts.append("thesis_counterexample")
                decision = "Review" if decision != "Wait" else decision
    return dict(task.summary(decision), elapsed_seconds=perf_counter() - start)


def comparison(data, truth):
    cases = keyed(data["cases"], ("listing", "cutoff"))
    expected = {(listing, cutoff) for listing in LISTINGS for cutoff in WINDOWS}
    facts = keyed(truth, ("listing", "cutoff"))
    if set(cases) != expected or set(facts) != expected:
        raise ValueError("Comparison must contain every preregistered case exactly once")
    for case in cases.values():
        if (scope(case, ("horizon_start", "horizon_end")) != WINDOWS[case["cutoff"]]
                or not case["basis"] or not case["period"] or case["period"] == case["previous_period"]
                or type(case["material_change_threshold"]) not in (int, float) or case["material_change_threshold"] <= 0):
            raise ValueError("Unexpected research basis, materiality, period or horizon")
    versioned = Evidence(data["evidence"])
    evaluations = {arm: {key: evaluate(f"{data['run']}:{key[1]}", case, arm, versioned)
                         for key, case in sorted(cases.items())} for arm in APPROACHES}
    reports = {}
    for arm, items in evaluations.items():
        supported = checked = missed = false = changed = 0
        for key, result in items.items():
            expected_events = set(facts[key]["material_alerts"])
            alerts = set(result["alerts"])
            missed += len(expected_events - alerts)
            false += len(alerts - expected_events)
            changed += evaluations["baseline"][key]["decision"] != result["decision"]
            supported += sum(row["supported"] for row in result["claims"])
            checked += len(result["claims"])
        reports[arm] = dict(evaluations=len(items), claims_supported=supported, claims_checked=checked,
                            support_rate=supported / checked if checked else None, missed_material_changes=missed,
                            false_alerts=false, changed_decisions=changed,
                            elapsed_seconds=sum(v["elapsed_seconds"] for v in items.values()), usage=dict(USAGE_UNKNOWN),
                            wait=sum(item["decision"] == "Wait" for item in items.values()), rows=list(items.values()))
    return reports, versioned.references


def evaluate_predictions(predictions, outcomes, cutoff):
    expected = keyed(outcomes, SCOPE)
    chains = defaultdict(list)
    for (identifier, _), row in keyed(predictions, ("id", "version")).items():
        kind = row["kind"]
        if kind not in ("management", "consensus", "agent"):
            raise ValueError("Forecast provenance must identify its origin")
        chains[(identifier, kind)].append(row)
    result = defaultdict(list)
    for (identifier, kind), versions in chains.items():
        versions.sort(key=lambda row: row["version"])
        eligible, issue = [], None
        for i, row in enumerate(versions, 1):
            try:
                published, ingested = at(row["published_at"]), at(row["ingested_at"])
                if (published > ingested or row["version"] != i or scope(row, SCOPE) != scope(versions[0], SCOPE)
                        or (i > 1 and (published < at(versions[i-2]["published_at"])
                                      or ingested <= at(versions[i-2]["ingested_at"])))):
                    raise ValueError("Invalid forecast revision chronology")
                if ingested <= cutoff:
                    eligible.append(row)
            except (AttributeError, KeyError, TypeError, ValueError):
                issue = "missing or invalid forecast dates or revision identity"
                break
        selected = eligible[-1] if eligible else versions[0]
        observed = expected.get(tuple(selected.get(key) for key in SCOPE))
        error, probability = None, selected.get("probability")
        if issue is None:
            try:
                if not eligible or observed is None:
                    issue = "outcome, basis, decision-time publication or exact horizon unavailable"
                elif selected["status"] in ("withdrawn", "blocked"):
                    issue = selected["status"]
                elif (selected["status"] != "active" or not
                      at(selected["ingested_at"]) < at(selected["horizon_start"]) < at(selected["horizon_end"])
                      <= at(observed["observed_at"])):
                    issue = "outcome ordering or forecast status invalid"
                elif probability is None or selected.get("explicit_probability") is not True:
                    issue = "no explicit probability"
                elif type(probability) not in (int, float) or not 0 <= probability <= 1 or type(observed["outcome"]) is not bool:
                    issue = "invalid probability or binary outcome"
                else:
                    error = (probability - int(observed["outcome"])) ** 2
            except (AttributeError, KeyError, TypeError, ValueError):
                issue = "missing or invalid outcome or horizon timestamps"
        result[kind].append(dict(id=identifier, retained_versions=versions, evaluated_version=selected["version"],
                                 squared_error=error, withheld=issue))
    reports = {}
    for kind in ("management", "consensus", "agent"):
        rows = result[kind]
        scores = [r["squared_error"] for r in rows if r["squared_error"] is not None]
        reports[kind] = dict(brier=sum(scores) / len(scores) if scores else None, scored=len(scores), rows=rows)
    return reports


def peer_multiple(rows, metric, period, basis, currency):
    peers = {}
    for row in rows:
        if scope(row, ("metric", "period", "basis", "currency")) != (metric, period, basis, currency):
            continue
        value, issuer = row["value"], row["issuer"]
        if not issuer or type(value) not in (int, float) or not isfinite(value) or value <= 0:
            continue
        if issuer in peers and peers[issuer] != value:
            raise ValueError("Same issuer has conflicting comparable peer multiple")
        peers[issuer] = value
    return dict(issuers=len(peers), median=median(peers.values()) if len(peers) >= 3 else None)


def aligned_correlation(first, second):
    dates = sorted(set(first) & set(second))
    a, b = ([s[date] for date in dates] for s in (first, second))
    if (len(dates) < 3 or not all(type(v) in (int, float) and isfinite(v) for v in a + b)
            or len(set(a)) < 2 or len(set(b)) < 2):
        return dict(matched_dates=len(dates), correlation=None)
    return dict(matched_dates=len(dates), correlation=correlation(a, b))


def audit_hypotheses(hypotheses, proposals):
    chains = defaultdict(list)
    for (identifier, _), row in keyed(hypotheses, ("id", "version")).items():
        if row["origin"] not in ("user_entry", "agent", "approved") or not row["evidence"] or not row["author"]:
            raise ValueError("Hypothesis origin and immutable evidence are required")
        if row["origin"] == "approved" and (type(row["weight"]) not in (int, float) or not 0 <= row["weight"] <= 1):
            raise ValueError("Approved weight must be between zero and one")
        at(row["at"])
        chains[identifier].append(row)
    for chain in chains.values():
        chain.sort(key=lambda row: row["version"])
        for i, row in enumerate(chain, 1):
            if (row["version"] != i or scope(row, ("listing", "domain", "horizon", "origin")) !=
                    scope(chain[0], ("listing", "domain", "horizon", "origin"))
                    or (i > 1 and at(row["at"]) <= at(chain[i-2]["at"]))):
                raise ValueError("Invalid immutable hypothesis revision")
    suggestions = []
    for proposal in proposals:
        if any(type(proposal[key]) not in (int, float) or not 0 <= proposal[key] <= 1 for key in ("weight", "allowed_delta")):
            raise ValueError("Proposed weight and allowed delta must be between zero and one")
        key = scope(proposal, ("listing", "domain", "horizon"))
        baseline = max((r for c in chains.values() for r in c if r["origin"] == "approved"
                        and scope(r, ("listing", "domain", "horizon")) == key and at(r["at"]) <= at(proposal["at"])),
                       default=None, key=lambda r: at(r["at"]))
        reasons = []
        if baseline is None or not proposal.get("validation_receipt"):
            reasons.append("missing scoped approval or validation")
        if baseline is not None:
            if abs(proposal["weight"] - baseline["weight"]) > proposal["allowed_delta"]:
                reasons.append("weight change exceeds tested threshold")
            if proposal["rating"] != baseline["rating"]:
                reasons.append("recommendation changed")
        if proposal.get("risk_breach") is True:
            reasons.append("risk limit breached")
        suggestions.append(dict(scope=key, approved_version=baseline["version"] if baseline else None,
                                approved_at=baseline["at"] if baseline else None,
                                approved_weight=baseline["weight"] if baseline else None,
                                weight_delta=proposal["weight"] - baseline["weight"] if baseline else None,
                                proposed_weight=proposal["weight"], applied=False, review_reasons=reasons))
    return dict(versions=[dict(row, sha256=digest(row)) for chain in chains.values() for row in chain], suggestions=suggestions)


def simulate_notices(entries):
    result, delivered = [], set()
    for row in entries:
        key = scope(row, ("kind", "subject", "period", "channel"))
        timing = [at(row[k]) for k in ("event_at", "observed_at", "verified_at", "dispatch_at")]
        if row["kind"] not in NOTIFICATIONS or not all(key) or timing != sorted(timing):
            raise ValueError("Invalid notification identity or clocks")
        reason = "duplicate notice" if key in delivered else None
        if row["kind"] == "immediate_holding_risk":
            holding = row.get("holding", {})
            if (not row.get("material") is True or holding.get("verified") is not True
                    or holding.get("listing") != row["subject"] or not holding.get("source")
                    or not timing[0] <= at(holding["confirmed_at"]) <= timing[2]):
                reason = "unverified holding or immaterial risk"
        if reason is None:
            delivered.add(key)
        result.append(dict(row, simulated_dispatch=reason is None, sent=False, reason=reason))
    return result


def review(data, truth):
    if data.get("synthetic") is not True or not data.get("run"):
        raise ValueError("This tool accepts explicitly synthetic inputs only")
    approaches, evidence = comparison(data, truth)
    request = data["peer_basis"]
    notifications = simulate_notices(data["notifications"])
    forecasts = evaluate_predictions(data["forecasts"], data["outcomes"], at(data["forecast_cutoff"]))
    dashboard = [["בדיקות מחקר מדומות", str(sum(arm["evaluations"] for arm in approaches.values()))],
                 ["התרעות מדומות שאושרו", str(sum(row["simulated_dispatch"] for row in notifications))],
                 ["התראות שנשלחו", "0"]]
    for arm, title in zip(APPROACHES, ("בסיס", "השוואת דוחות", "השוואת דוחות וביקורת תזה")):
        row = approaches[arm]
        dashboard.append([title, f"{row['missed_material_changes']} שינויים הוחמצו · {row['false_alerts']} התרעות שווא"])
    dashboard.append(["תחזיות מפורשות למדד Brier", " · ".join(
        f"{label} {forecasts[kind]['scored']}/{len(forecasts[kind]['rows'])}" for kind, label in
        (("management", "הנהלה"), ("consensus", "קונצנזוס"), ("agent", "סוכן")))])
    return dict(synthetic=True, input_sha256=digest(data), expected_cases_sha256=digest(truth),
                evaluations=approaches, evidence=evidence, forecasts=forecasts,
                peer_multiple=peer_multiple(data["peers"], **request), correlation=aligned_correlation(*data["series"]),
                hypotheses=audit_hypotheses(data["hypotheses"], data["proposals"]),
                notifications=notifications, dashboard_rows=dashboard)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", type=Path)
    parser.add_argument("truth", type=Path)
    parser.add_argument("out", type=Path)
    args = parser.parse_args()
    data, truth = [json.loads(path.read_text(encoding="utf-8")) for path in (args.input, args.truth)]
    result = review(data, truth)
    with args.out.open("x", encoding="utf-8") as handle:
        json.dump(result, handle, indent=2, allow_nan=False)
        handle.write("\n")
    print(f"Evaluated {sum(arm['evaluations'] for arm in result['evaluations'].values())} fictional research cases.")


if __name__ == "__main__":
    main()
