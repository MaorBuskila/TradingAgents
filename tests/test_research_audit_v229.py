import json
from pathlib import Path

import pytest

from scripts import research_audit_v229 as audit


@pytest.fixture
def sample():
    root = Path(__file__).parent / "fixtures"
    return [json.loads((root / name).read_text()) for name in ("research-v229-inputs.json", "research-v229-expected.json")]


def test_preregistered_comparison_reuses_identities_and_reserves_summary(sample):
    report = audit.review(*sample)
    assert [record["evaluations"] for record in report["evaluations"].values()] == [8, 8, 8]
    assert [record["missed_material_changes"] for record in report["evaluations"].values()] == [4, 3, 1]
    assert [record["false_alerts"] for record in report["evaluations"].values()] == [1, 0, 1]
    notes = [note for arm in report["evaluations"].values() for note in arm["rows"]]
    assert len({tuple(note["key"]) for note in notes}) == 24
    assert all(len(note["steps"]) <= 5 and note["steps"][-1]["status"] == "summary" for note in notes)
    assert all(note["usage"]["billed_input_tokens"] is None for note in notes)
    assert report["forecasts"]["agent"]["brier"] == pytest.approx(0.1024)
    assert report["forecasts"]["management"]["brier"] is None
    assert report["peer_multiple"] == {"issuers": 3, "median": 14}
    assert report["correlation"] == {"matched_dates": 3, "correlation": None}


def test_cached_missing_future_and_revision_keep_evidence_scoped(sample):
    data, _ = sample
    evidence = audit.Evidence(data["evidence"])
    case = next(row for row in data["cases"] if row["listing"] == "LAB3")
    task = audit.Evaluation("test", case, "baseline", evidence)
    first = task.request("filing", case["period"])
    assert first["status"] == "not_published" and task.request("filing", case["period"]) is first
    assert task.request("unknown", case["period"])["status"] == "missing"
    assert len(task.steps) == 2
    assert task.claim("fact", "margin", 123, ["unavailable"]) is False and task.summary("Review")["decision"] == "Wait"


@pytest.mark.parametrize("change, reason", [
    (lambda d: d["outcomes"][0].pop("observed_at"), "timestamps"),
    (lambda d: d["outcomes"][0].update(observed_at="2025-04-07T19:00:00Z"), "ordering"),
    (lambda d: d["forecasts"][2].update(probability=1.1), "probability"),
    (lambda d: d["forecasts"][2].update(ingested_at=None), "dates"),
])
def test_brier_withholds_invalid_timestamps_and_probabilities(sample, change, reason):
    data, _ = sample
    change(data)
    result = audit.evaluate_predictions(data["forecasts"], data["outcomes"], audit.at(data["forecast_cutoff"]))
    row, = [item for item in result["agent"]["rows"] if item["id"] == "manager"]
    assert row["squared_error"] is None and reason in row["withheld"]
    assert len(row["retained_versions"]) == 2


def test_simulated_notices_reject_reverse_clock_and_suppress_duplicates(sample):
    data, _ = sample
    rows = audit.simulate_notices(data["notifications"])
    assert sum(row["simulated_dispatch"] for row in rows) == 6
    assert not any(row["sent"] for row in rows)
    assert rows[-2]["reason"] == "duplicate notice" and "unverified" in rows[-1]["reason"]
    data["notifications"][0]["dispatch_at"] = "2025-03-31T12:00:00Z"
    with pytest.raises(ValueError, match="clocks"):
        audit.simulate_notices(data["notifications"])


def test_weight_proposal_requires_evidence_and_existing_approval(sample):
    data, _ = sample
    data["proposals"][0]["validation_receipt"] = ""
    result = audit.audit_hypotheses(data["hypotheses"], data["proposals"])
    row, = result["suggestions"]
    assert row["approved_weight"] == 0.10 and row["approved_at"] and not row["applied"]
    assert set(row["review_reasons"]) == {"missing scoped approval or validation", "recommendation changed"}
    data["proposals"][0]["weight"] = -0.1
    with pytest.raises(ValueError, match="zero and one"):
        audit.audit_hypotheses(data["hypotheses"], data["proposals"])
