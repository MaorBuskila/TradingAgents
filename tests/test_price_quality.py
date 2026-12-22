from datetime import datetime
from types import SimpleNamespace

import pandas as pd
import pytest

from tradingagents.dataflows import y_finance
from tradingagents.dataflows.nvda_inputs import NvdaInputs, filing_facts
from tradingagents.dataflows.price_quality import price_csv, reconcile

DAY = "2025-07-02"
STAMP = "2025-07-02T21:00:00Z"


def pages(a=8, b=8, c=8):
    return {
        "ChartExchange": [f"L1: {DAY}|10|12|{a}|11|-1%|1,200"],
        "Stock Analysis": [f"Jul 2, 2025|10|12|{b}|11|9|-1%|1,200"],
        "Investing.com": [f"Jul 02, 2025|11|9|10|12|{c}|1.2K"],
    }


@pytest.mark.parametrize("lows,valid", [((8, 8.015, 8), True), ((8, 8.01, 8.02), False),
                                        ((8, 8.02, 8.05), False), ((8, 8.03, 8.03), True)])
def test_consensus(lows, valid):
    check = reconcile("NVDA", DAY, pages(*lows))
    assert check["verified"] is valid
    assert check["quotes"]["Investing.com"]["volume"] == 1200
    if lows[1] == 8.03:
        assert check["excluded"] == ["ChartExchange"]
        assert check["selected"] == "Stock Analysis"


def test_rejected_and_single():
    data = pages(c=13)
    data["Stock Analysis"].append("L56: Jul 2, 2025")
    data["ChartExchange"] += pages(7)["ChartExchange"]
    result = reconcile("NVDA", DAY, data)
    assert result["verified"] is None and len(result["rejected"]) == 2
    assert not reconcile("NVDA", "2025-07-03", data)["selected"]


def test_no_tail_or_future():
    dates = pd.bdate_range(end=DAY, periods=372).strftime("%Y-%m-%d")
    frame = pd.DataFrame(dict(Date=dates, Close=1))
    assert len(price_csv(frame, dates[-267], DAY, None).splitlines()) == 270
    assert "coverage=partial" in price_csv(frame, "2020-01-01", DAY, None)
    earlier = price_csv(frame, dates[0], dates[-2], reconcile("NVDA", DAY, pages()))
    assert DAY not in earlier and "rows=371" in earlier


def test_inputs(tmp_path):
    packet = dict(asOf=STAMP, expected=DAY, symbol="NVDA")
    data = dict(packet=packet, sessions=[DAY], pages=pages(), news=[[], []])
    inputs = NvdaInputs(data, [], DAY, tmp_path)
    assert inputs.check["verified"] and inputs.tool("get_stock_data", "AMD", DAY, DAY).startswith("Unavailable")
    with pytest.raises(ValueError, match="duplicate"):
        NvdaInputs(data, [inputs.check["quotes"]["ChartExchange"]], DAY, tmp_path)
    packet["symbol"] = "AMD"
    with pytest.raises(ValueError, match="symbol"):
        NvdaInputs(data, [], DAY, tmp_path)


def test_cashflow():
    def src(fp, end, value, accession):
        return dict(fp=fp, start="2024-01-01", end=end, value=value, accession=accession,
                    scope="consolidated", tag="NetCashProvidedByUsedInOperatingActivities",
                    cik=1045810, unit="USD", fy=2024, form="10-Q", publishedAt="2024-08-01",
                    acceptedAt=STAMP, observedAt=STAMP, firstSeenAt=STAMP,
                    url=f"https://www.sec.gov/Archives/edgar/data/1045810/{accession}/test.htm")
    prior = src("Q1", "2024-03-31", 11, "1")
    now = src("Q2", "2024-06-30", 15, "2")
    field = dict(status="calculated", method="difference", sources=[now, prior], value=4)
    q = dict(periodStart="2024-04-01", periodEnd=now["end"], fy=2024, fp="Q2", accession="2",
             fields=dict(operatingCashFlow=field))
    cutoff = datetime.fromisoformat(STAMP.replace("Z", "+00:00"))
    assert list(filing_facts(q, cutoff)) == ["operatingCashFlow"]
    for override in [dict(unit="shares"), dict(end="2024-03-30"), dict(value=1),
                     dict(observedAt="2025-07-03T00:00:00Z"), dict(url="https://example.org")]:
        field["sources"] = [now, {**prior, **override}]
        assert not filing_facts(q, cutoff)


def test_yahoo_end(monkeypatch):
    def history(start, end):
        assert end == "2025-07-03"
        return pd.DataFrame({"Close": [100, 101]}, index=pd.to_datetime([DAY, end]))
    monkeypatch.setattr(y_finance.yf, "Ticker", lambda symbol: SimpleNamespace(history=history))
    out = y_finance.get_YFin_data_online("NVDA", DAY, DAY)
    assert DAY + ",100" in out and "2025-07-03,101" not in out


def test_prior_conflict_blocks_current_consensus(tmp_path):
    data = pages()
    for name, lines in pages(8, 8.02, 8.05).items():
        data[name] += [lines[0].replace(DAY, "2025-07-01").replace("2, 2025", "1, 2025")]
    inputs = NvdaInputs(dict(packet=dict(asOf=STAMP, expected=DAY, symbol="NVDA"),
                             sessions=["2025-07-01", DAY], pages=data, news=[[], []]), [], DAY, tmp_path)
    assert inputs.checks[DAY]["verified"] is True
    assert inputs.check["verified"] is False and inputs.check["unresolved"] == ["2025-07-01"]
