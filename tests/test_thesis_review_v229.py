import json
from pathlib import Path

import pytest

from scripts.thesis_review_v229 import review


@pytest.fixture
def sample():
    return json.loads((Path(__file__).parent / "fixtures" / "thesis-v229.json").read_text())


def test_original_technical_entry_stays_separate_from_approved_thesis(sample):
    result = review(sample)
    initial, challenge, pending = result["cases"]
    assert initial["effective_approval"] is None and initial["decision"] == "Wait"
    assert challenge["effective_approval"] == 3 and challenge["routing"] == "bounded_challenge"
    assert challenge["challenge"]["max_rounds"] == 1 and challenge["decision"] == "Wait"
    assert pending["effective_approval"] == 3 and pending["conditions"]["required"][0]["passed"] is None
    assert pending["routing"] == "request_evidence" and not any(case["weight_applied"] for case in result["cases"])
    assert result["original_entry"]["signal"] == "technical" and result["current_horizon"] == "multi-year-operating-milestones"


def test_claim_cannot_pass_after_its_retest_date(sample):
    row = sample["reviews"][1]
    row["as_of"] = "2026-05-01T20:00:00Z"
    result = review(sample)["cases"][1]
    assert result["routing"] == "request_evidence" and result["challenge"] is None
    assert result["conditions"]["required"][0]["passed"] is None


def test_old_draft_cannot_be_substituted_for_the_approved_version(sample):
    sample["reviews"][1]["conditions"]["required"][0]["claim"] = "draft-margin"
    result = review(sample)["cases"][1]
    assert result["effective_approval"] == 3 and result["decision"] == "Wait"
    assert result["conditions"]["required"][0]["passed"] is None


@pytest.mark.parametrize("change, reason", [
    (lambda d: d["entry"].update(basis="gain_since_purchase"), "Original rationale"),
    (lambda d: d["versions"][2].update(author_role="fictional_agent"), "Only the fictional owner"),
    (lambda d: d["versions"][2].update(text="new revision"), "Only the fictional owner"),
    (lambda d: d["versions"][2].update(effective_at="2026-01-31T00:00:00Z"), "effective before"),
    (lambda d: d["claims"][1].update(at="2026-01-01T00:00:00Z"), "dates are inconsistent"),
    (lambda d: d["claims"][1].update(horizon="five sessions"), "horizon or authored"),
    (lambda d: d["reviews"][1]["conditions"]["stop"][0].update(value=1), "Boolean claims"),
])
def test_thesis_provenance_and_dates_fail_closed(sample, change, reason):
    change(sample)
    with pytest.raises(ValueError, match=reason):
        review(sample)


def test_exposure_and_price_only_gate_uses_wait(sample):
    sample["claims"][1]["domain"] = "price"
    sample["reviews"][1]["limits"]["cash_min"] = 0.19
    case = review(sample)["cases"][1]
    assert case["decision"] == "Wait" and "cash" in case["exposure"]["breaches"]
    assert "substantive required conditions not met" in case["reasons"] and case["weight_applied"] is False
