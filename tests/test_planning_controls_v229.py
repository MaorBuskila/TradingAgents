"""Check fictional cash timing, research coverage and immutable simulation eligibility."""
from copy import deepcopy
import json
from pathlib import Path
import sys

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from planning_controls_v229 import allocations, journal, paper_eligibility, reserve, run, triage

FIXTURE = Path(__file__).with_name("fixtures") / "planning-controls-v1.json"


@pytest.fixture
def case():
    return json.loads(FIXTURE.read_text(encoding="utf-8"))


def test_reserve_timing_priority_and_peak(case):
    result = run(case)["reserves"]
    assert result["base"]["required_today_ils"] == 150000
    assert result["base"]["free_ils"] == 20000
    assert result["early"]["required_today_ils"] == 180000
    assert result["early"]["gap_ils"] == 10000
    assert result["indexed"]["required_today_ils"] == 153000
    assert result["expenses"]["gap_ils"] == 5000
    assert result["delayed_saving"]["gap_ils"] == 20000
    assert result["delayed_saving"]["timeline"][-1]["running_gap"] == 0


def test_same_time_needs_explicit_order_and_no_protected_money_touched(case):
    sample = case["reserve"]["base"]
    sample["flows"][-2]["order"] = 10
    with pytest.raises(ValueError, match="priority"):
        reserve(sample)
    sample["available_ils"] = 29999
    with pytest.raises(ValueError, match="Protected"):
        reserve(sample)


def test_allocation_looks_through_funds_and_protects_reserve(case):
    result = allocations(case["allocation"]["base"])
    assert result["proposed"] == "index-topup"
    assert result["alternative"] == "underweight-topup"
    assert result["remaining_cash_ils"] == 14000
    rows = {row["option"]: row for row in result["rows"]}
    assert rows["index-topup"]["proposed_fee_ils"] == 14
    assert rows["index-topup"]["fund_changes"]["FA"] == pytest.approx(1197.2)
    assert rows["existing-add"]["direct_changes"]["FA"] == 5986
    assert set(rows["existing-add"]["blockers"]) == {"company_cap", "sector_cap"}
    assert rows["new-name"]["blockers"] == ["coverage_or_confidence"]
    thin = allocations(case["allocation"]["cash_protected"])
    assert thin["proposed"] is None and thin["remaining_cash_ils"] == 8500


def test_decisions_keep_prior_evidence_and_corrections_do_not_revise_history(case):
    request = case["journal"]
    results = journal(request["entries"], request["decisions"])["decisions"]
    assert results[0]["repeated_observations"] == 1 and "J5" not in results[0]["known"]
    assert results[1]["recommend_pattern_review"] and results[1]["counterevidence"] == 1
    assert not results[2]["recommend_pattern_review"] and results[2]["counterevidence"] == 2
    assert not any(row["bias_attributed"] for row in results)
    request["entries"][-1]["corrects"] = "missing"
    with pytest.raises(ValueError, match="Correction"):
        journal(request["entries"], request["decisions"])


def test_triage_uses_source_deduplication_horizon_overlap_and_budget(case):
    result = triage(case["triage"])
    assert result["investigate"] == ["fresh-low-overlap", "verified-smaller"]
    candidates = {row["candidate"]: row for row in result["rows"]}
    assert candidates["fresh-low-overlap"]["coverage"] == 2
    assert candidates["fresh-low-overlap"]["skipped_or_duplicate_receipts"] == 1
    assert candidates["stale-partial"]["reasons"] == ["stale_or_partial_coverage"]
    assert candidates["different-horizon"]["reasons"] == ["different_horizon"]


def test_immutable_paper_retries_and_rewrites(case):
    result = paper_eligibility(case["paper"])
    assert len(result["ledger"]) == 5
    assert not result["paper_opened"] and not result["trade_authorized"]
    assert set(result["counts"]) == {"eligible_simulation", "duplicate", "conflicting_rewrite",
                                    "version_input_changed", "missing_validation", "risk_breach",
                                    "late_decision", "entry_test_failed"}
    initial = case["paper"][0]
    offset = dict(initial, window_start="2027-01-04T09:30:00-05:00")
    assert paper_eligibility([initial, offset])["attempts"][-1]["status"] == "duplicate"
    malformed = deepcopy(initial)
    del malformed["assumptions"]["benchmark"]
    with pytest.raises(ValueError, match="benchmark"):
        paper_eligibility([malformed])
    late_data = deepcopy(initial)
    late_data["assumptions"]["data_through"] = "2027-01-03T21:00:00Z"
    with pytest.raises(ValueError, match="unavailable"):
        paper_eligibility([late_data])
