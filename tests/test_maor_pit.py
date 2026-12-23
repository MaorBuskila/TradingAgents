"""Boundary checks for the v22.4.3 history and idle cash inputs."""
from datetime import date, datetime
from pathlib import Path
import sys

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from maor_pit import cash_ledger, cash_returns, load_membership, member_on


def rates(tmp_path, lines):
    src = tmp_path / "rates.csv"
    src.write_text("observation_date,DGS3MO\n" + lines)
    return src


def membership(tmp_path, rows):
    src = tmp_path / "members.csv"
    src.write_text("ticker,company,start_date,end_date\n" + rows)
    return load_membership(src)


def test_reissued_symbol_keeps_exclusive_boundaries(tmp_path):
    m = membership(tmp_path, "X,Two,2019-06-04,\nX,One,2001-01-01,2019-06-03\n")
    assert [s.company for s in m["X"]] == ["One", "Two"]
    assert member_on(m, "X", datetime(2001, 1, 1))
    assert not member_on(m, "X", "2019-06-03")
    assert member_on(m, "X", date(2019, 6, 4))
    assert not member_on(m, "Y", "2019-06-04")


@pytest.mark.parametrize("rows", [
    "", "A,One,2020-01-03,2020-01-03\n",
    "A,One,2011-01-05,2020-01-03\nA,Two,2019-01-03,\n",
    "A,One,2011-01-05,\nA,Two,2019-01-03,\n",
])
def test_reject_invalid_membership(tmp_path, rows):
    with pytest.raises(ValueError):
        membership(tmp_path, rows)


def test_ignore_same_day_and_later_quotes_count_weekends(tmp_path):
    p = rates(tmp_path, "2024-01-04,3.65\n2024-01-05,7.30\n2024-01-08,99\n")
    sessions = ["2024-01-05", "2024-01-08", "2024-01-09"]
    assert cash_returns(p, sessions) == pytest.approx([0, .0003, .0002])
    assert [d for d, _ in cash_ledger(p, sessions)] == [
        None, date(2024, 1, 4), date(2024, 1, 5)]


def test_missing_quotes_do_not_overwrite_zero_or_negative_rates(tmp_path):
    p = rates(tmp_path, "2023-12-29,-0.10\n2024-01-01,\n2024-01-02,0\n2024-01-03,.\n")
    result = cash_returns(p, ["2024-01-02", "2024-01-03", "2024-01-04"])
    assert result == pytest.approx([0, -.001 / 365, 0])


@pytest.mark.parametrize("r", [
    "", "2023-12-28,5\n", "2024-01-05,5\n", "2024-01-04,nan\n",
    "2024-01-04,5\n2024-01-04,6\n", "2024-01-04,5\n2024-01-03,5\n",
])
def test_no_backfill_or_stale_quotes(tmp_path, r):
    with pytest.raises(ValueError):
        cash_returns(rates(tmp_path, r), ["2024-01-05", "2024-01-08"])


def test_nonascending_sessions(tmp_path):
    with pytest.raises(ValueError):
        cash_returns(rates(tmp_path, "2024-01-04,3\n"), ["2024-01-05"] * 2)
