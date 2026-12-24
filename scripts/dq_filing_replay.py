"""Replay saved SEC filings and graph tool receipts without model or network calls."""
import argparse
from hashlib import sha256
import json
from pathlib import Path
from tempfile import TemporaryDirectory

from tradingagents.dataflows import dq_sec
from tradingagents.dataflows.config import get_config, set_config
from tradingagents.dataflows.dq_v228 import PanelInputs


def load(path):
    return json.loads(path.read_text(encoding="utf-8"))


def replay(graph, tools):
    receipts = {}
    for reference, entry in tools.items():
        name = entry["tool"]
        value = graph.tool(name, *entry["args"])
        missing = value.startswith("Unavailable")
        receipts[reference] = dict(sha256=sha256(value.encode("utf-8")).hexdigest(), tool=name,
                                   status="error" if missing else "ok")
        if entry["args"][1:2] == ["annual"]:
            receipts[reference]["response"] = value if missing else json.loads(value)
    return receipts


def archive_hashes(baseline, refreshed):
    previous = {row["file"]: row["sha256"] for row in baseline["inputs"] if "file" in row}
    return {row["file"]: dict(baseline=previous[row["file"]], refreshed=row["sha256"],
                             matched=previous[row["file"]] == row["sha256"])
            for row in refreshed["inputs"] if row.get("file") in previous}


def run(baseline, archive, debt_symbols):
    audit = load(baseline / "audit.json")
    symbol, day = audit["ticker"], audit["day"]
    bundle = load(baseline / "cards" / symbol / day / "inputs.json")
    archived_receipts = load(baseline / "tool_results.json")
    cutoff = bundle["market"]["close_at"]
    ciks = load(baseline / "sec" / "map.json")
    annual = dq_sec.collect(symbol, cutoff, archive=archive, cik=ciks[symbol], period="annual")
    annual_ids = {ref for ref, entry in audit["tools"].items() if entry["args"][1:2] == ["annual"]}
    previous_config = dict(get_config())
    try:
        with TemporaryDirectory() as folder:
            set_config(dict(data_cache_dir=folder))
            legacy = replay(PanelInputs(bundle, folder), audit["tools"])
        with TemporaryDirectory() as folder:
            set_config(dict(data_cache_dir=folder))
            updated = replay(PanelInputs({**bundle, "annual_sec": annual}, folder), audit["tools"])
    finally:
        set_config(previous_config)
    original_matches = [ref for ref, saved in archived_receipts.items()
                        if {key: legacy[ref][key] for key in saved} == saved]
    preserved = [ref for ref in archived_receipts if ref not in annual_ids and legacy[ref] == updated[ref]]
    original_quarter = bundle["sec"]
    refreshed_quarter = dq_sec.collect(symbol, cutoff, archive=archive, cik=ciks[symbol])
    debt = {}
    for ticker in debt_symbols:
        original = load(baseline / "sec" / (ticker + ".json"))
        refreshed = dq_sec.collect(ticker, cutoff, archive=archive, cik=ciks[ticker])
        debt[ticker] = dict(original=original, refreshed=refreshed,
                            archive_hashes=archive_hashes(original, refreshed))
    return dict(symbol=symbol, as_of=cutoff, total=len(archived_receipts), original_matches=original_matches,
                unchanged_nonannual=preserved, annual_requests={ref: updated[ref] for ref in sorted(annual_ids)},
                annual=annual, debt=debt, original_quarter_status=original_quarter["status"],
                refreshed_quarter=refreshed_quarter, quarter_archive_hashes=archive_hashes(original_quarter, refreshed_quarter))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--baseline", type=Path, required=True)
    parser.add_argument("--sec-archive", type=Path, required=True)
    parser.add_argument("--debt-symbols", nargs="+", default=["AMZN", "QCOM"])
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    result = run(args.baseline, args.sec_archive, args.debt_symbols)
    with args.out.open("x", encoding="utf-8") as output:
        json.dump(result, output, indent=2, allow_nan=False)
        output.write("\n")
    hits = sum(row["status"] == "ok" for row in result["annual_requests"].values())
    print(f"Original receipts {len(result['original_matches'])}/{result['total']}. "
          f"Unchanged nonannual {len(result['unchanged_nonannual'])}. "
          f"Annual responses {hits}/{len(result['annual_requests'])}.")
    complete = (len(result["original_matches"]) == result["total"]
                and len(result["unchanged_nonannual"]) + len(result["annual_requests"]) == result["total"]
                and hits == len(result["annual_requests"]) > 0
                and all(item["refreshed"]["fields"]["debt"]["value"] is not None for item in result["debt"].values()))
    return int(not complete)


if __name__ == "__main__":
    raise SystemExit(main())
