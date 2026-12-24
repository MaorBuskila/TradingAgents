"""Replay frozen and newly captured market evidence without network calls."""
import argparse
from collections import Counter
from hashlib import sha256
import json
from pathlib import Path

import requests

from scripts.dq_v2292_capture import urls
from tradingagents.dataflows import data_quality, dq_dividends, dq_market, dq_market_evidence as evidence
from tradingagents.dataflows import dq_panel_market as panel, dq_prices

BASE_DAY = "2026-12-23"
API_SOURCES = {"stockanalysis": panel.SA, "yahoo": panel.YF, "nasdaq": "Nasdaq"}
ISSUER_DOMAINS = {"CRH": "crh.com"}


def load(path):
    return json.loads(path.read_text(encoding="utf-8"))


def price_receipt(identity, source, url, fetched_at, digest, rows, **metadata):
    return dict(identity, source=source, family=source, url=url, fetched_at=fetched_at,
                sha256=digest, basis="raw", session="regular", rows=rows,
                adjusted_basis="vendor_adjusted_close" if source in (panel.SA, panel.YF) else None,
                **metadata)


def action_receipt(identity, source, reference, terms, **metadata):
    return dict(identity, source=source, family=source, role="provider",
                url=reference["url"], fetched_at=reference["fetched_at"], sha256=reference["sha256"],
                events=[dict(date=day, amount_basis="unspecified", **event) for day, event in sorted(terms.items())
                        if event["kind"] in ("cash_dividend", "split", "unsupported", "multiple", "spinoff")],
                **metadata)


def archived(path):
    raw = path.read_bytes()
    market = json.loads(raw)
    symbol = path.stem
    if market["symbol"] != symbol:
        raise ValueError("Mismatched archived ticker")
    identity, digest = panel.instrument(symbol), sha256(raw).hexdigest()
    prices, actions, attempts = [], [], market["attempts"]
    peer_rows = {}
    if "history_crosscheck" in market:
        verified = panel.verify_crosscheck(market)
        for entry in verified["records"]:
            if "row" in entry:
                peer_rows.setdefault(entry["source"], []).append(entry["row"])
    primary_seen = set()
    for attempt in attempts:
        source, url = attempt["source"], attempt["url"]
        captured = attempt.get("fetched_at")
        if not captured:
            continue
        # Legacy market files bind complete API history to the first
        # successfully collected range, and save disqualified target quotes.
        series = []
        if source not in primary_seen and not attempt.get("history_issue"):
            series = market["series"].get(source, [])
            if series:
                primary_seen.add(source)
        if not series:
            series = peer_rows.pop(source, [])
        targets = [attempt["quote"]] if attempt.get("quote") is not None else [
            b for b in market["bars"] if b["source"] == source and b["fetched_at"] == captured]
        rows = [*series, *targets]
        if rows and not (symbol == "CRH" and source == "Investing.com"):
            prices.append(price_receipt(identity, source, url, captured, attempt.get("sha256", digest),
                                        rows, evidence_kind="source_excerpt",
                                        limitation="Archived normalized sample; payload may be absent"))
        if source == panel.YF and market.get("events") is not None:
            actions.append(action_receipt(identity, source, dict(attempt, sha256=attempt.get("sha256", digest)),
                                          market["events"], evidence_kind="source_excerpt",
                                          limitation="Archived chart event quantities have no gross/net label"))
    return market, prices, actions


def _valid_api_rows(response, source, symbol, url, dates):
    wanted, seen, rows, invalid = set(dates), set(), {}, []
    for day, values in dq_market._read(source, response, symbol, dates[-1], url):
        if day not in wanted:
            continue
        if day in seen:
            raise ValueError("Repeated session in raw API response")
        seen.add(day)
        try:
            rows[day] = dq_market._bar(day, values)
        except panel.ERRORS:
            invalid.append(day)
    return [rows[day] for day in dates if day in rows], sorted(invalid)


def api_capture(root, symbol, dates):
    identity, prices, actions, attempts = panel.instrument(symbol), [], [], []
    for path in sorted(root.glob(f"*-{symbol}-*.json")):
        raw = load(path)
        if raw["symbol"] != symbol:
            raise ValueError("Mismatched API capture ticker")
        source = API_SOURCES[raw["provider"]]
        allowed = dict(urls(raw["provider"], symbol))
        if raw["url"] != allowed.get(raw["range"]):
            raise ValueError("Wrong canonical API provider, ticker or range")
        if dq_market.instant(raw["fetched_at"]) < dq_market.instant(raw["started_at"]):
            raise ValueError("Impossible API capture order")
        note = {**raw, "source": source}
        body = None
        if "payload" in raw:
            expected = path.with_suffix(".body")
            if expected.name != raw["payload"]:
                raise ValueError("Wrong API payload reference")
            body = expected.read_bytes()
            if raw["sha256"] != sha256(body).hexdigest():
                raise ValueError("API payload digest mismatch")
        if raw.get("status") != 200:
            attempts.append(note)
            continue
        if body is None:
            raise ValueError("Successful API capture lacks a payload")
        try:
            response = requests.Response()
            response.encoding = "utf-8"
            response._content = body
            if source == panel.YF:
                chart, = response.json()["chart"]["result"]
                meta = chart["meta"]
                expected_exchanges = ("NMS", "NGM", "NCM") if identity["venue"] == "XNAS" else ("NYQ",)
                if meta["exchangeName"] not in expected_exchanges or meta["instrumentType"] != "EQUITY":
                    raise ValueError("Wrong Yahoo security or listing venue")
            rows, invalid = _valid_api_rows(response, source, symbol, raw["url"], dates)
            if not rows:
                raise ValueError("No valid rows in requested session window")
            prices.append(price_receipt(identity, source, raw["url"], raw["fetched_at"], raw["sha256"], rows,
                                        range=raw["range"], limitation="Retrospective API capture"))
            if source == panel.YF:
                terms = dq_market.events(chart, set(dates))
                if terms is not None:
                    actions.append(action_receipt(identity, source, raw, terms,
                                                  limitation="Chart event quantities have no gross/net label"))
            note.update(rows=len(rows), invalid_sessions=invalid)
        except panel.ERRORS as exc:
            note["invalid_response"] = str(exc)
        attempts.append(note)
    return prices, actions, attempts


def sup_action_receipts(paths, symbol, dates):
    items = []
    lower, upper = dates[0], dates[-1]
    for path in paths:
        records = load(path)
        if not isinstance(records, list):
            raise ValueError("Expected action receipt list")
        for record in records:
            if record["symbol"] != symbol:
                continue
            selected = [event for event in record["events"] if lower <= event["date"] <= upper]
            coverage = record.get("coverage")
            if not selected and coverage is None:
                continue
            items.append(dict(record, events=selected))
    return items


def exact_legacy_replay(market, review):
    symbol, day = market["symbol"], market["day"]
    primary = review["history_source"]
    history = market["series"][primary]
    price = dq_prices.assess(market["bars"], history, symbol=symbol, day=day, as_of=market["captured_at"])
    actions, _ = data_quality._actions(market, history, primary)
    adjustment = dq_dividends.assess_adjustments(market, actions, primary)
    if price != review["prices"] or adjustment != review["adjustments"] or actions != review["actions"]:
        raise ValueError(f"Archived v22.8 computation changed for {symbol}")
    return dict(price_status=price["status"], action_status=adjustment["status"],
                prior_gate=review["card"]["gate"])


def diagnostic_rows(refs, rows, dates):
    # Preserve one complete publisher response, including its original target
    # observation even if another range disagrees. This is arithmetic only.
    options = [(index, values) for index, values in rows.items()
               if not refs[index]["adjusted_missing"]]
    if not options:
        return None, {}
    index, values = min(options, key=lambda entry: (refs[entry[0]]["family"] != panel.SA, entry[0]))
    return index, {day: (values[dates[i-1]], values[day]) for i, day in enumerate(dates) if i > 0}


def session_report(symbol, dates, close, prices, actions, *, provenance, observed_through):
    identity = panel.instrument(symbol)
    price, rows = evidence.audit_prices(prices, identity, dates, close, observed_through)
    index, prices_by_date = diagnostic_rows(price["receipts"], rows, dates)
    action = evidence.audit_actions(actions, identity, dates, close, observed_through,
                                    issuer_domain=ISSUER_DOMAINS.get(symbol), price_rows=prices_by_date)
    adjusted = evidence.audit_adjusted(price, rows, action, dates)
    day = dates[-1]
    reports = price["days"]
    return dict(symbol=symbol, day=day, close_at=close, observed_through=observed_through,
                capture_vintage=provenance, prices={k: v for k, v in price.items() if k != "days"},
                price_session_counts=Counter(row["status"] for row in reports.values()),
                target_prices={key: rows[key][day] for key in rows if day in rows[key]},
                target_comparison=reports[day], earlier_price_conflicts={
                    date: row for date, row in reports.items() if date != day and row["status"] == "conflict"},
                actions=action, adjusted=adjusted, diagnostic_price_receipt=index,
                retrospective=True, trade_authorized=False, backtest_eligible=False)


def observations_end(default, actions, prices):
    times = [dq_market.instant(default)]
    times.extend(dq_market.instant(row["fetched_at"]) for row in [*actions, *prices] if row.get("fetched_at"))
    return max(times).isoformat()


def sources_summary(rows):
    return dict(observations=len(rows),
                raw_compare=Counter(r["target_comparison"]["status"] for r in rows),
                adjustment_status=Counter(r["adjusted"]["status"] for r in rows),
                action_evidence_status=Counter(r["actions"]["status"] for r in rows),
                observed_target_adjusted=Counter(len({r["prices"]["receipts"][i]["family"]
                    for i, bar in r["target_prices"].items() if bar.get("adj_close") is not None}) for r in rows),
                complete_publisher_adjustments=Counter(len(set(r["adjusted"]["complete_receipts"].values()))
                                                       for r in rows),
                target_range_conflicts=sum(bool(r["target_comparison"]["excluded_families"]) for r in rows))


def api_impact(report, history):
    excluded = report["target_comparison"]["excluded_families"]
    bars = {}
    for index, bar in report["target_prices"].items():
        reference = report["prices"]["receipts"][index]
        source = reference["family"]
        if source not in excluded and reference["evidence_kind"] == "response":
            bars.setdefault(source, dict(bar, source=source, family=source,
                        symbol=report["symbol"], currency="USD", basis=reference["basis"],
                        session="regular", fetched_at=reference["fetched_at"]))
    result = dq_prices.assess(list(bars.values()), history, symbol=report["symbol"],
                              day=report["day"], as_of=report["observed_through"])
    return dict(raw_status=result["status"], changed=result["impact"]["changed"],
                publishers=list(bars), issues=result["issues"],
                impact_available=result["impact"]["available"],
                observed_research_gate=result["gate"], trade_authorized=False)


def matched_impact(comparison):
    statuses = Counter()
    counts = Counter()
    for row in comparison.values():
        old, after = row["baseline"], row["api"]
        comparable = after["impact_available"]
        counts["comparable_symbols"] += comparable
        counts["api_not_comparable"] += not comparable
        counts["api_sensitive"] += comparable and bool(after["changed"])
        if old["price_status"] == "conflict":
            counts["original_conflicts"] += 1
            counts["original_conflicts_comparable"] += comparable
            counts["original_conflicts_still_conflict"] += comparable and after["raw_status"] == "conflict"
        if old["changed"]:
            counts["original_sensitive"] += 1
            counts["original_sensitive_comparable"] += comparable
            counts["original_sensitive_still_sensitive"] += comparable and bool(after["changed"])
        statuses[after["raw_status"]] += 1
    return dict(counts=counts, api_status=statuses, rows=comparison)


def run(args):
    baseline_markets = sorted((args.baseline / "market").glob("*.json"))
    symbols = set(args.symbols)
    if set(p.stem for p in baseline_markets) != set(panel.SYMBOLS):
        raise ValueError("Frozen baseline panel is incomplete")
    args.output.mkdir(parents=True, mode=0o700, exist_ok=False)
    separate_sessions, legacy, attempts, impact = {}, {}, [], {}

    def save(row):
        key = f"{row['capture_vintage']}/{row['day']}"
        separate_sessions.setdefault(key, []).append(row)
        path = args.output / key / f"{row['symbol']}.json"
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(row, indent=2, allow_nan=False)+"\n", encoding="utf-8")

    for path in baseline_markets:
        symbol = path.stem
        if symbol not in symbols:
            continue
        market, prices, actions = archived(path)
        day = market["day"]
        if day != BASE_DAY:
            raise ValueError("Wrong baseline session")
        review = load(args.baseline / "cards" / symbol / day / "review.json")
        if not args.skip_legacy_replay:
            legacy[symbol] = exact_legacy_replay(market, review)
        dates, close = dq_market.sessions(market["as_of"])
        saved_actions = sup_action_receipts(args.action_evidence, symbol, dates)
        original = session_report(symbol, dates, close, prices, actions, provenance="v22.8",
                                  observed_through=market["captured_at"])
        save(original)
        if saved_actions:
            save(session_report(symbol, dates, close, prices, [*actions, *saved_actions],
                                provenance="v22.8-with-later-terms",
                                observed_through=observations_end(market["captured_at"], saved_actions, prices)))
        if args.api_captures:
            # Read each original payload once, then subset independently by
            # the exchange calendar for each requested historical close.
            calendars = {target: dq_market.sessions(f"{target}T23:59:00Z")
                         for target in args.api_day}
            all_dates = sorted({date for stage, _ in calendars.values() for date in stage})
            api_prices, api_actions, api_attempts = api_capture(args.api_captures, symbol, all_dates)
            attempts.extend(api_attempts)
            for target, (window, finish) in calendars.items():
                if window[-1] != target:
                    raise ValueError("API day is not an exchange session")
                wanted = set(window)
                rows = [dict(row, rows=[bar for bar in row["rows"] if bar["date"] in wanted])
                        for row in api_prices]
                terms = [dict(item, events=[event for event in item["events"] if event["date"] in wanted])
                         for item in api_actions]
                terms.extend(sup_action_receipts(args.action_evidence, symbol, window))
                for extra in args.price_evidence:
                    rows.extend(record for record in load(extra) if record["symbol"] == symbol and
                                (record.get("target_day") or record["rows"][-1]["date"]) == target)
                capture_end = observations_end(finish, terms, rows)
                report = session_report(symbol, window, finish, rows, terms, provenance="api-recollection",
                                        observed_through=capture_end)
                if target == day:
                    history = market["series"][review["history_source"]]
                    report["same_history_target_impact"] = api_impact(report, history)
                    impact[symbol] = dict(
                        baseline=dict(price_status=review["prices"]["status"],
                                      changed=review["prices"]["impact"]["changed"]),
                        api=report["same_history_target_impact"])
                save(report)
    if args.earlier_archive:
        for path in sorted(args.earlier_archive.glob("*.json")):
            if path.stem not in symbols:
                continue
            market, prices, actions = archived(path)
            dates, close = dq_market.sessions(market["as_of"])
            if dates[-1] == BASE_DAY:
                raise ValueError("Earlier archive is the baseline day")
            save(session_report(path.stem, dates, close, prices, actions, provenance="earlier-archive",
                                observed_through=market["captured_at"]))
    summary = dict(sessions={key: sources_summary(rows) for key, rows in separate_sessions.items()},
                   exact_legacy_replay=legacy,
                   api_status_by_source={source: Counter(
                       str(row.get("status", row.get("error"))) for row in attempts if row["source"] == source)
                       for source in sorted({row["source"] for row in attempts})},
                   price_tolerance_usd=float(evidence.TOLERANCE), trade_authorized=False,
                   independently_repeated_live_closes=False)
    if attempts:
        (args.output / "api-attempts.json").write_text(json.dumps(attempts, indent=2)+"\n", encoding="utf-8")
    if impact:
        matched = matched_impact(impact)
        (args.output / "matched-impact.json").write_text(json.dumps(matched, indent=2)+"\n", encoding="utf-8")
        summary["matched_impact"] = {k: v for k, v in matched.items() if k != "rows"}
    (args.output / "summary.json").write_text(json.dumps(summary, indent=2)+"\n", encoding="utf-8")
    return summary


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--baseline", required=True, type=Path)
    parser.add_argument("--api-captures", type=Path)
    parser.add_argument("--action-evidence", type=Path, action="append", default=[])
    parser.add_argument("--price-evidence", type=Path, action="append", default=[])
    parser.add_argument("--earlier-archive", type=Path)
    parser.add_argument("--api-day", action="append", default=[])
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--symbols", nargs="+", choices=panel.SYMBOLS, default=panel.SYMBOLS)
    parser.add_argument("--skip-legacy-replay", action="store_true")
    args = parser.parse_args()
    if not args.api_day:
        args.api_day = ["2026-12-21", "2026-12-22", BASE_DAY]
    if len(args.api_day) != len(set(args.api_day)) or len(args.symbols) != len(set(args.symbols)):
        parser.error("Repeated session or ticker")
    summary = run(args)
    print(json.dumps({key: value for key, value in summary.items() if key != "exact_legacy_replay"}, indent=2))


if __name__ == "__main__":
    main()
