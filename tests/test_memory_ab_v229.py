import pytest

from scripts import memory_ab_v229 as study


def test_fixed_assignments_balance_each_responder_and_each_ticker():
    assert [study.assignment(study.DAYS[0], symbol, "control") for symbol in study.SYMBOLS] == ["one", "two", "one"]
    for symbol in study.SYMBOLS:
        a, b = study.DAYS
        assert study.assignment(a, symbol, "control") == study.assignment(b, symbol, "memory")
        assert study.assignment(b, symbol, "control") == study.assignment(a, symbol, "memory")
        assert study.assignment(b, symbol, "control") != study.assignment(b, symbol, "memory")


@pytest.mark.parametrize("day", study.DAYS)
def test_calendar_windows_keep_outcomes_separate(day):
    evidence = study.sessions(day)
    outcomes = study.sessions(day, scoring=True)
    assert len(evidence) == 31 and len(outcomes) == 6
    assert evidence[-1] == outcomes[0] == day
    assert set(evidence) & set(outcomes) == {day}
    assert evidence[5] < evidence[-21]


def test_rebased_and_daily_tolerance_no_missing_or_substituted_closes():
    dates = study.sessions(study.DAYS[0])
    reference = {symbol: dict(zip(dates, range(100, 131))) for symbol in ("AAPL", "SPY")}
    alternate = {symbol: {day: 2 * close for day, close in prices.items()} for symbol, prices in reference.items()}
    _, gaps = study.compare(reference, alternate, dates, "AAPL")
    assert gaps == {"rebased_bp": 0, "daily_bp": 0}
    alternate["SPY"][dates[16]] *= 1.002
    with pytest.raises(ValueError, match="Price discrepancy"):
        study.compare(reference, alternate, dates, "AAPL")
    alternate["SPY"][dates[16]] = None
    with pytest.raises(ValueError, match="Invalid or missing"):
        study.compare(reference, alternate, dates, "AAPL")
    del alternate["SPY"][dates[16]]
    with pytest.raises(KeyError):
        study.compare(reference, alternate, dates, "AAPL")


def test_scoring_requires_a_frozen_decision_receipt_first(tmp_path, monkeypatch):
    monkeypatch.setattr(study, "quotes", lambda *args: pytest.fail("Outcome prices must stay unread"))
    with pytest.raises(FileNotFoundError):
        study.score(tmp_path / "price", tmp_path, tmp_path)
