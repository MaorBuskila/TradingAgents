import json
from pathlib import Path

import pytest

from scripts.portfolio_review_v229 import review


@pytest.fixture
def sample():
    return json.loads((Path(__file__).parent / "fixtures" / "portfolio-v229.json").read_text())


def test_reconciled_valuation_flow_and_wrapper_basis(sample):
    report = review(sample)
    latest = report["snapshots"][-1]
    assert latest["total"] == 675 and latest["excluded"] == ["paper-position", "watch-only"]
    assert all(s["verified"] for s in report["snapshots"])
    assert report["matched_internal_transfers"] == 1 and sum(report["external_flows"].values()) == 10
    assert report["performance"]["return_net_of_external_flows"] == pytest.approx(0.03794642857)
    stock, = [row for row in latest["positions"] if row["id"] == "lab1"]
    assert stock["cost"]["currency"] == "EUR" and stock["reporting_cost"] == 72
    cover = report["exposure"]
    assert cover["company_direct"]["LAB1@XNAS"] == 110 and cover["company_indirect"]["LAB1@XNAS"] == 84
    assert cover["company"]["LAB1@XNAS"] == 194 and cover["denominator"] == 675


def test_cash_comparison_holds_assumptions_and_releases_mature_cash(sample):
    report = review(sample)
    rows = {(row["policy"], row["scenario"]): row for row in report["simulations"]}
    assert len(rows) == 10
    cases = {scenario: row for (policy, scenario), row in rows.items() if policy == "fixed-amount"}
    assert cases["baseline"]["history"][0]["total"] > cases["delay-only"]["history"][0]["total"]
    assert cases["baseline"]["history"][0]["total"] > cases["shock-only"]["history"][0]["total"]
    adverse = cases["delayed-shock"]
    assert [action["position"] for action in adverse["actions"]][:2] == ["lab1", "lab-fund"]
    assert adverse["actions"][0]["reasons"]["weakened_reason"] and adverse["actions"][0]["taxes"] > 0
    assert adverse["history"][1]["released_cash"] == 50
    lacking = cases["no-sale-stress"]
    assert lacking["remaining_deficit"] > 0 and lacking["action_count"] == 0


def test_missing_quantity_blocks_financial_inference(sample):
    sample["snapshots"][-1]["positions"][0]["quantity"] = None
    report = review(sample)
    snapshot = report["snapshots"][-1]
    assert snapshot["total"] is None and snapshot["missing_quantities_or_prices"] == ["lab1"]
    assert report["performance"]["return_net_of_external_flows"] is None and report["simulations"] == []


@pytest.mark.parametrize("change, reason", [
    (lambda d: d["snapshots"][0]["positions"][5].update(liquid_on="tomorrow"), "isoformat"),
    (lambda d: d["snapshots"][0]["accounts"][0].update(control_total=None), "control total"),
    (lambda d: d["flows"].pop(0), "Unmatched internal transfer"),
    (lambda d: d["flows"][-1].update(at="2025-03-05T19:00:00Z"), "ending valuation"),
    (lambda d: d["benchmark"].update(currency="ILS"), "Benchmark"),
    (lambda d: d["scenarios"].append(d["scenarios"][0]), "identity"),
    (lambda d: d["scenarios"][0]["funding"].append(dict(position="unknown", speculative_reason="synthetic")), "not a held"),
    (lambda d: d["scenarios"][0]["shocks"].update({"2025-03-10": {"watch-only": -0.2}}), "outside"),
    (lambda d: d["policies"][0]["targets"].append(dict(step=0, unit="fraction", value=0.2)), "target steps"),
    (lambda d: d["composition"][0]["components"][0].update(weight=1), "exceed"),
])
def test_withhold_on_invalid_accounting_inputs(sample, change, reason):
    change(sample)
    with pytest.raises(ValueError, match=reason):
        review(sample)
