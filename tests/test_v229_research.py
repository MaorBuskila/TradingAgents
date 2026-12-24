"""Fail-closed cases for offline v22.9 coverage and calibration evidence."""
from hashlib import sha256
import json
from pathlib import Path
import sys
from types import SimpleNamespace

import numpy as np
import pandas as pd
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from coverage_v229 import active_days, classify, membership, spy_regimes
from delist_v229 import _secondary
from dq_v2292_dividends import check_page, legacy_classification
from replay_calibration_v229 import verify_forecast
from tradingagents.dataflows.dq_panel_market import SA


def quote(day, *, ticker="CRH", close=100):
    return dict(date=pd.Timestamp(day), ticker=ticker, open=100., high=101., low=99., close=close,
                adj_close=close, volume=1000., dividends=0., stock_splits=1.)


def test_membership_is_inclusive_exclusive_and_preserves_suffixes():
    dates = pd.date_range("2026-12-21", periods=4)
    members = pd.DataFrame([dict(ticker="REUSE-200103", start=dates[0], end=dates[2]),
                            dict(ticker="REUSE", start=dates[1], end=None)])
    expected = active_days(membership(members), dates)
    assert expected.loc[expected.ticker.eq("REUSE-200103"), "date"].tolist() == list(dates[:2])
    assert expected.loc[expected.ticker.eq("REUSE"), "date"].tolist() == list(dates[1:])
    duplicate = pd.concat([members, members.iloc[[0]]], ignore_index=True)
    with pytest.raises(ValueError, match="Repeated"):
        membership(duplicate)
    duplicate.loc[2, "end"] = dates[3]
    with pytest.raises(ValueError, match="Overlapping"):
        membership(duplicate)


def test_missing_and_invalid_prices_are_distinct():
    dates = pd.date_range("2026-12-21", periods=5)
    expected = pd.DataFrame({"ticker": ["CRH"]*5, "date": dates})
    observed = pd.DataFrame([quote(dates[1]), quote(dates[3], close=0)])
    known_edges = pd.DataFrame({"first": dates[[1]], "last": dates[[3]]}, index=["CRH"])
    result = classify(expected, observed, known_edges)
    assert result.missing.tolist() == [True, False, True, False, True]
    assert result.invalid.tolist() == [False, False, False, True, False]
    assert result.before_first_archive_row.sum() == result.after_last_archive_row.sum() == 1
    assert result.between_archive_rows.sum() == 1
    assert result.invalid_close.sum() == 1 and result.close_only.sum() == 0
    with pytest.raises(ValueError, match="Repeated"):
        classify(expected, pd.concat([observed, observed]), known_edges)


def test_close_only_prices_remain_usable_for_close_coverage():
    day = pd.Timestamp("2026-12-21")
    expected = pd.DataFrame({"ticker": ["CRH"], "date": [day]})
    observed = pd.DataFrame([dict(quote(day), open=np.nan, high=np.nan, low=np.nan, volume=np.nan)])
    edge = pd.DataFrame({"first": [day], "last": [day]}, index=["CRH"])
    result = classify(expected, observed, edge).iloc[0]
    assert result.usable_closes and result.close_only and result.invalid and not result.valid


def test_spy_regime_is_delayed_and_missing_price_cannot_be_skipped():
    dates = pd.bdate_range("2025-01-01", periods=204)
    rows = pd.DataFrame([dict(quote(day, ticker="SPY", close=100.+i), open=100.+i,
                              high=101.+i, low=99.+i) for i, day in enumerate(dates)])
    rows.loc[200, ["open", "close", "adj_close", "low"]] = 1.
    regimes = spy_regimes(rows, dates)
    assert regimes.iloc[199] == "unavailable"
    assert regimes.iloc[200] == "up"
    assert regimes.iloc[201] == "sideways"
    rows = rows.loc[~rows.date.eq(dates[199])]
    assert spy_regimes(rows, dates).iloc[-1] == "unavailable"


@pytest.mark.parametrize("edited", [(1, 0, .6), (1, 4, 0), (0, 4, 0), (0, 0, np.nan), (0, 3, -1)])
def test_illegal_forecast_data_is_rejected(edited):
    base = np.array([[.6, .6, 1., 2., 1.], [np.nan]*5])
    verify_forecast(base, 1, .5, .5)
    base[edited[:2]] = edited[2]
    with pytest.raises(ValueError, match="Forecast missing"):
        verify_forecast(base, 1, .5, .5)


def test_cutoff_is_strict_and_inactive_slots_are_empty():
    verify_forecast(np.array([[.55, .6, 1., 2., 0.]]), 1, .55, .55)
    with pytest.raises(ValueError, match="prefix"):
        verify_forecast(np.array([[.55, .6, 1., 2., 0.]]), 2, .55, .55)
    with pytest.raises(ValueError, match="Forecast missing"):
        verify_forecast(np.array([[.55, .6, 1., 2., 0.]]), 0, .55, .55)


def test_dividend_receipt_digest_instrument_and_later_row(tmp_path):
    url = "https://stockanalysis.com/stocks/crh/dividend/"
    page = f'''<link rel="canonical" href="{url}"><meta name="description" content="CRH (CRH)"/>
    <p>Real-Time Price · USD</p><table><tr><th>Ex-Dividend Date</th><th>Cash Amount</th>
    <th>Record Date</th><th>Pay Date</th></tr>
    <tr><td>Dec 22, 2026</td><td>$0.390</td><td>Dec 22, 2026</td><td>Dec 23, 2026</td></tr>
    <tr><td>Jan 4, 2027</td><td>$0.400</td><td>Jan 4, 2027</td><td>Jan 8, 2027</td></tr></table>'''
    html, meta = tmp_path / "CRH.html", tmp_path / "CRH.json"
    html.write_text(page)
    receipt = dict(symbol="CRH", source=SA, url=url, status=200, sha256=sha256(html.read_bytes()).hexdigest(),
                   fetched_at="2026-12-24T07:15:00Z")
    meta.write_text(json.dumps(receipt))
    result = check_page(tmp_path, "CRH", ["2026-12-22", "2026-12-23"])
    assert [e["date"] for e in result["events"]] == ["2026-12-22"]
    assert result["events"][0]["amount_basis"] == "unspecified"
    assert "coverage" not in result
    html.write_text(page.replace("(CRH)", "(WRONG)"))
    with pytest.raises(ValueError, match="receipt"):
        check_page(tmp_path, "CRH", ["2026-12-22"])
    receipt["sha256"] = sha256(html.read_bytes()).hexdigest()
    meta.write_text(json.dumps(receipt))
    with pytest.raises(ValueError, match="instrument"):
        check_page(tmp_path, "CRH", ["2026-12-22"])


def test_old_action_arithmetic_does_not_splice_in_conflicting_target():
    dates = ["2026-12-22", "2026-12-23"]
    a = [dict(date=d, open=100., high=110., low=99., close=100., adj_close=100.) for d in dates]
    b = [dict(a[-1], close=100.02)]
    receipts = [dict(family=SA, range="5Y", rows=a), dict(family=SA, range="2Y", rows=b)]
    result = legacy_classification(receipts, [{"events": []}], "CRH", dates)
    assert result["status"] == "blocked" and result["issues"] == ["conflicting_primary_range_targets"]
    a.pop(0)
    assert legacy_classification(receipts, [{"events": []}], "CRH", dates)["status"] == "blocked"


def test_secondary_delist_placeholder_only_and_last_date_bound(tmp_path):
    url = "https://stockanalysis.com/stocks/ctlt/history/"
    page = f'''<link rel="canonical" href="{url}"><meta name="description" content="Catalent (CTLT)"/>
    <table><tr><th>Date</th><th>Open</th><th>High</th><th>Low</th><th>Close</th><th>Adj. Close</th>
    <th>Change</th><th>Volume</th></tr>
    <tr><td>Dec 18, 2024</td><td>63.48</td><td>63.48</td><td>63.48</td><td>63.48</td><td>63.48</td><td>-</td><td>-</td></tr>
    <tr><td>Dec 17, 2024</td><td>63.49</td><td>63.50</td><td>63.44</td><td>63.48</td><td>63.48</td><td>-</td><td>13,882,060</td></tr></table>'''
    file = tmp_path / "CTLT-history.html"
    args = dict(symbol="CTLT", last_date="2024-12-17")
    file.write_text(page)
    last = SimpleNamespace(close=63.48, adj_close=63.48, volume=13882060)
    result = _secondary(file, args, last)
    assert result["skipped_nontrading_placeholders"] == ["2024-12-18"]
    assert not result["independent_upstream"] and result["volume_diff"] == 0
    file.write_text(page.replace("<td>-</td></tr>", "<td>12</td></tr>", 1))
    with pytest.raises(ValueError, match="last traded session"):
        _secondary(file, args, last)
    file.write_text(page.replace('description" content="Catalent (CTLT)', 'description" content="Catalent (BAD)'))
    with pytest.raises(ValueError, match="listing"):
        _secondary(file, args, last)
