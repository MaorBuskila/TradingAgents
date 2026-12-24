import math

import exchange_calendars as xc
import pandas as pd
import pytest

from scripts import allocation_v229 as allocation


@pytest.fixture
def frames():
    dates = xc.get_calendar("XNYS").sessions_in_range("2024-01-01", "2026-11-30")
    closes = pd.DataFrame({symbol: [100 + (i * 0.03) + (j + 1) * math.sin(i / 7)
                                    for i in range(len(dates))] for j, symbol in enumerate(allocation.SYMBOLS)}, index=dates)
    return closes * 0.999, closes


def test_all_twelve_arms_have_matched_controls(frames):
    summary, ledger = allocation.execute(*frames)
    paths = summary["paths"]
    assert len(paths) == 144 and summary["ledger_rows"] == len(ledger)
    expected = {("allocation", arm) for arm in allocation.ALLOCATIONS} | {("additions", arm) for arm in allocation.ADDITIONS}
    assert {(item["family"], item["policy"]) for item in paths} == expected
    assert all(row["net_twr_benchmark_spread"] == 0 for row in paths if row["policy"] == "benchmark" and row["completed"])
    assert all(row["closing_wealth"] is not None for row in ledger if row["obligation_deficit"] == 0)


def test_adjust_open_and_refuse_invalid_prices(tmp_path):
    days = pd.DatetimeIndex(["2025-03-03", "2025-03-04"])
    raw = pd.DataFrame([dict(date=day, ticker=ticker, open=100, close=105, adj_close=210)
                        for day in days for ticker in allocation.SYMBOLS])
    opens, closes = allocation.normalize(raw, days)
    assert opens.at[days[0], "SPY"] == 200 and closes.at[days[0], "SPY"] == 210
    with pytest.raises(ValueError, match="Missing or invalid aligned"):
        allocation.normalize(raw.iloc[:-1], days)
    with pytest.raises(ValueError, match="duplicated"):
        allocation.normalize(pd.concat([raw, raw.head(1)]), days)
    fixture = tmp_path / "wrong.parquet"
    fixture.write_bytes(b"not the pinned archive")
    with pytest.raises(ValueError, match="SHA-256"):
        allocation.read_prices(fixture)


def test_monthly_cash_target_self_finances_fees_and_uses_opening_flows(frames):
    opens, closes = frames
    common = (opens, closes, allocation.signals(closes), 2025, "allocation", "benchmark", "ordinary")
    five, ledger = allocation.run_path(*common, 5)
    ten, _ = allocation.run_path(*common, 10)
    first = ledger[0]
    assert first["deposit"] == 500 and first["cash_before_payment"] == 10500
    assert first["target_cash_ratio"] == pytest.approx(first["achieved_cash_ratio"])
    assert first["daily_time_weighted_return"] == pytest.approx(first["closing_wealth"] / 10500 - 1)
    assert first["fees"] == pytest.approx(first["gross_turnover"] * 0.0005)
    assert ten["fees"] > five["fees"] and ten["net_twr"] < five["net_twr"]


def test_signals_cannot_use_the_current_close(frames):
    _, closes = frames
    day = pd.Timestamp("2025-03-03")
    altered = closes.copy()
    altered.loc[day] *= 10
    one, two = allocation.signals(closes), allocation.signals(altered)
    for key in ("previous", "vol60"):
        assert one[key].loc[day].equals(two[key].loc[day])
    for key in ("mean200", "mean20", "prior_date"):
        assert one[key].at[day] == two[key].at[day]
    assert allocation.allocation("combined", day, one) == allocation.allocation("combined", day, two)


def test_delayed_deposits_cannot_be_invested_early_and_opening_holding_stays_fixed(frames):
    opens, closes = frames
    result, ledger = allocation.run_path(opens, closes, allocation.signals(closes), 2025,
                                         "additions", "monthly", "deposit_delayed", 5)
    assert ledger[0]["deposit"] == 0 and ledger[0]["contribution_cash"] == 0
    assert [trade["sleeve"] for trade in ledger[0]["trades"]] == ["opening_holding"]
    assert ledger[5]["deposit"] == 500 and ledger[5]["trades"] == []
    assert all(row["opening_holding_shares"] == ledger[0]["opening_holding_shares"] for row in ledger)
    assert result["original_holding"]["capital_inclusive_of_fee"] == 8000
    assert result["additional_capital"]["deposited"] == 6000


def test_payment_deficit_stops_before_any_trade(frames):
    _, closes = frames
    falling = pd.DataFrame({sym: [100 * 0.98 ** i for i in range(len(closes))] for sym in allocation.SYMBOLS}, index=closes.index)
    result, ledger = allocation.run_path(falling, falling, allocation.signals(falling), 2025,
                                         "allocation", "benchmark", "payment_doubled", 5)
    last = ledger[-1]
    assert not result["completed"] and result["net_twr"] is None and result["unpaid_obligation"] > 0
    assert last["deposit"] == 500 and last["payment_due"] == 1500 and last["payment_paid"] == 0
    assert last["trades"] == [] and last["closing_wealth"] is None


def test_drawdown_starts_at_initial_wealth_and_marks_undefined_ratios():
    lost = allocation.risk([-0.1, 0])
    assert lost["max_drawdown"] == pytest.approx(-0.1) and lost["drawdown_status"] == "unresolved"
    recovered = allocation.risk([-0.1, 1 / 9])
    assert recovered["drawdown_status"] == "recovered" and recovered["trough_to_recovery_sessions"] == 1
    flat = allocation.risk([0, 0, 0])
    assert flat["sharpe"] is None and flat["sortino"] is None
