"""Offline test cases for cohort selection, prediction inputs and funding mechanics."""
from pathlib import Path
import sys

import numpy as np
import pandas as pd
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from backtest_v2242 import CAPITAL, execute, spy_control
from cohort_v2243 import draw, key
from fit_v2244 import clean
from replay_v2245 import comparator, interval, metrics, portfolio, settlement_table, sleeve


def test_ranking_does_not_use_suffix_and_holdout_does_not_reuse_fixed_symbols():
    assert key("XYZ-201004", 2008)[0] == key("XYZ", 2008)[0]
    intervals = pd.DataFrame(dict(
        ticker=["OLD","FUTURE","GOOD","AAPL"],
        start=pd.to_datetime(["2011-01-01","2025-01-01","2011-01-01","2011-01-01"]),
        end=pd.to_datetime(["2024-12-31",None,"2025-01-03",None])))
    assert draw(intervals, 2025, 1).ticker.tolist() == ["GOOD"]
    with pytest.raises(ValueError):
        draw(intervals, 2025, 2)
    with pytest.raises(ValueError):
        draw(pd.concat([intervals, intervals]), 2025, 1)


def test_invalid_price_never_backfilled():
    d = pd.DataFrame([[1.,3.,1.,2.,100,1.],[1.,1.,1.,2.,100,1.],[2.,3.,1.,3.,0.,3.]],
                     columns=["open","high","low","close","volume","adj_close"])
    r = clean(d)
    assert list(r.iloc[0]) == [.5,1.5,.5,1.,100.]
    assert r.iloc[1:].isna().all().all()
    with pytest.raises(ValueError):
        clean(pd.concat([d,d]))


def sample(n=5):
    a = np.tile([100.,101.,99.,100.,3.,0.],(n,1))
    a[0,5] = 1
    return a


def test_original_rsi_result_survives_new_engine():
    bars = sample(35)
    bars[3,:4] = [97,99,95,96]
    bars[7:,5] = 1
    bars[11,1] = 108
    old = execute("ABC",list(range(35)),np.c_[bars,bars[:,5]],"new",5,1000)
    new = sleeve("ABC",list(range(35)),bars,"rsi",1000,np.zeros(35),.0005)
    np.testing.assert_allclose(old.equity,new[0])
    assert new[3][2] == len(old.ledger)


@pytest.mark.parametrize("stress,exit,why", [("",97,"both_stop"),("target",104.5,"both_target")])
def test_sniper_signal_at_previous_close_and_ambiguous_order(stress,exit,why):
    bars = sample(3)
    bars[1] = [100,105,96,101,80,0]
    log = []
    nav,plan,_,stats = sleeve("A",[0,1,2],bars,"sniper",1000,[0,.01,.02],.001,
                              stress=stress,ledger=log)
    assert plan.tolist() == [0,1000,0]
    assert (log[0]["exit"],log[0]["reason"]) == (exit,why)
    assert log[0]["shares"] == pytest.approx(1010/100.1)
    assert nav[-1] == pytest.approx(1010/100.1 * exit * .999 * 1.02)
    assert stats[4] == 1


@pytest.mark.parametrize("name,end", [("rsi",10),("sniper",20)])
def test_timeout(name,end):
    ledger = []
    sleeve("A",range(22),sample(22),name,1000,np.zeros(22),0.,ledger=ledger)
    assert (ledger[0]["sessions"],ledger[0]["exit_day"],ledger[0]["reason"]) == (end,end,"timeout")


@pytest.mark.parametrize("op,reason", [(90.,"gap_stop"),(115.,"gap_target")])
def test_gap_uses_open(op,reason):
    bars = sample()
    bars[2,:4] = [op,op+1,op-1,op]
    ledger = []
    sleeve("A",range(5),bars,"sniper",1000,np.zeros(5),0.,ledger=ledger)
    assert ledger[0]["reason"] == reason and ledger[0]["exit"] == op


def test_merger_compensation_only_when_due():
    bars = sample()
    bars[2:] = np.nan
    ledger = []
    nav = sleeve("A",range(5),bars,"sniper",1000,np.zeros(5),0.,(1,4,110),ledger=ledger)[0]
    assert nav.tolist() == [1000,1000,1000,1000,1100]
    assert ledger[0]["reason"] == "settlement"
    stress = sleeve("A",range(5),bars,"sniper",1000,np.zeros(5),0.,(1,4,110),"zero_exit")[0]
    assert stress[-1] == 0


def test_gap_freezes_signals_and_does_not_move_order():
    bars = sample()
    bars[1] = np.nan
    result = sleeve("A",range(5),bars,"sniper",1000,np.zeros(5),0.)
    assert result[3][2] == 0
    assert result[1].tolist() == [0,1000,0,0,0]


def test_no_trade_from_end_of_year_and_no_reallocation_from_missing_names():
    a = sample()
    a[-1,5] = 1
    b = sample()
    b[:,5] = 0
    both = [(range(5),2,{"A":({"sniper":x},None)}) for x in (a,b)]
    nav,weights,s = portfolio(both,"sniper",np.zeros(10),0)
    assert weights.tolist() == [0,.5,.5,.5,.5,0,0,0,0,0]
    assert s["trades"] == 1 and nav[-1] == CAPITAL


def test_spy_control_reconciles_with_original():
    a = sample()
    w = np.array([0.,.6,1.,.2,0.])
    a[-1,3] = 99
    original, curve = spy_control(a,w,5)
    nav,paid,_ = comparator(a[:,[0,3]],w,np.zeros(5),.0005)
    np.testing.assert_allclose(curve,nav)
    assert paid == pytest.approx(original["cost"])
    with pytest.raises(ValueError):
        comparator(a[:,[0,3]],w*2,np.zeros(5),.0005)


def test_liquidation_fee_and_cash_only():
    bars = sample()[:,[0,3]]
    rf = np.arange(5)/10000
    nav,_,_ = comparator(bars,np.ones(5),rf,.001)
    assert nav[-1] == pytest.approx(CAPITAL*.999/1.001)
    cash,_,_ = comparator(bars,np.zeros(5),rf,.001)
    assert metrics(cash,rf)["sharpe"] is None
    assert cash[-1] == pytest.approx(CAPITAL*np.prod(1+rf))


def test_joint_resampling_and_initial_drawdown():
    v = np.linspace(.95,1.02,23)*CAPITAL
    assert interval(v,v)["high_pp"] == 0
    assert metrics(v,np.zeros(len(v)))["drawdown_pct"] == pytest.approx(-5)
    with pytest.raises(ValueError):
        interval(v[:2],v[:2])


@pytest.mark.parametrize("change", [dict(source=""),dict(quote_date="2025-05-20"),dict(price=300),
                                    dict(ratio=-1),dict(adj_factor=.3),dict(acquirer="")])
def test_bad_issuer_events(tmp_path,change):
    row = dict(symbol="S",source="https://example.org",quote_date="2025-05-19",
               effective="2025-05-18",date="2025-05-19",last_date="2025-05-16",
               cash=2,ratio=1,acquirer="A",stock_price=49,price=51,adj_factor=1)
    f = tmp_path/"event.csv"
    pd.DataFrame([dict(row,**change)]).to_csv(f,index=False)
    with pytest.raises(ValueError):
        settlement_table(f)


def test_acceptance_cannot_be_won_on_one_metric():
    from assess_v2245 import assess
    rows = pd.DataFrame([dict(strategy=name, bps=cost, scenario="main", return_pct=ret,
                              sharpe=ret/3,drawdown_pct=-10+ret)
                         for name,ret in (("sniper",4.),("sniper_control",3.)) for cost in (5,10)])
    ci = pd.DataFrame([dict(strategy="sniper",block=20,count=10000,low_pp=-.1,high_pp=3)])
    assert not assess(rows,ci,"sniper")["passes"]
    ci["low_pp"] = .1
    assert assess(rows,ci,"sniper")["passes"]
    rows.loc[0,"sharpe"] = np.nan
    assert not assess(rows,ci,"sniper")["passes"]
    with pytest.raises(ValueError):
        assess(rows.iloc[:-1],ci,"sniper")
