"""Offline comparison of two DT gates, passive baskets and planned exposure controls."""
import argparse
from hashlib import sha256
from pathlib import Path

import numpy as np
import pandas as pd

from backtest_v2242 import CAPITAL, COSTS, require, statistics
from cohort_v2243 import CAL, FIXED
from maor_pit import cash_ledger

EXITS = {"sniper": (1.5, 20), "rsi": (2., 10), "hold": (0., 0)}
DEALS = "6074c9622940e9cdf2b9fd2ab9a855e840a9b0474b281a4692d602abac49e486"
DGS = "d00032fc6d6905f2ac63462a55d1523118832495389d5c2b1f3a151cd7876d4d"


def metrics(nav, rf):
    out, dd = statistics(nav, CAPITAL)
    excess = np.diff(np.r_[CAPITAL,nav]) / np.r_[CAPITAL,nav[:-1]] - rf
    sigma = excess.std(ddof=1)
    out["sharpe"] = np.sqrt(252) * excess.mean() / sigma if sigma > 1e-12 else None
    downside = np.sqrt(np.mean(np.minimum(excess, 0.)**2))
    out["sortino"] = np.sqrt(252) * excess.mean() / downside if downside > 1e-12 else None
    trough = int(np.argmin(dd))
    highs = np.flatnonzero(np.r_[True, dd == 0.])
    peak = int(highs[highs <= trough][-1])
    later = highs[highs > trough]
    out["recovery_sessions"] = 0 if not dd.min() else (int(later[0] - peak) if len(later) else None)
    out["underwater_at_end"] = bool(dd[-1] < 0.)
    return out


def interval(nav, matched, block=20, count=10000):
    """Circular paired bootstrap of annualized mean daily spread in percentage points."""
    require(len(nav) == len(matched) and len(nav) >= block > 0 and count > 0, "Bootstrap size")
    def returns(values):
        return values / np.r_[CAPITAL,values[:-1]] - 1
    diff = returns(nav) - returns(matched)
    n = len(diff)
    k, r = divmod(n, block)
    rng = np.random.default_rng(2245)
    starts = rng.integers(0,n,size=(count,k+bool(r)))
    sums = np.r_[0.,np.cumsum(np.tile(diff,2))]
    spans = (sums[starts[:,:k]+block] - sums[starts[:,:k]]).sum(axis=1)
    if r:
        spans += sums[starts[:,-1]+r] - sums[starts[:,-1]]
    lo, hi = np.quantile(spans / n * 25200, [.025,.975])
    return dict(annual_mean_pp=diff.mean()*25200, low_pp=lo, high_pp=hi, block=block, count=count)


def comparator(bars, weights, rf, fee):
    """SPY rebalanced on net flow only. Prior closing cash earns the same rate."""
    require(len(bars) == len(weights) == len(rf) and np.all((weights >= 0) & (weights <= 1)),
            "Invalid target exposure")
    cash, units, paid, interest = CAPITAL, 0., 0., 0.
    nav = np.empty(len(rf))
    for i, (op, close) in enumerate(bars):
        interest += cash * rf[i]
        cash *= 1 + rf[i]
        held = units * op
        diff = weights[i] * (cash + held) - held
        order = diff / (1 + np.sign(diff) * fee * weights[i])
        cash -= order + abs(order)*fee
        units = (held + order)/op
        paid += abs(order)*fee
        require(cash > -1e-6 and units >= -1e-8, "Leveraged control")
        nav[i] = cash + units * close
    sale = units * bars[-1,1] * fee
    nav[-1] -= sale
    return nav, paid + sale, interest


def settlement_table(path):
    s = pd.read_csv(path, dtype={"symbol": str})
    require(s.symbol.is_unique, "Duplicate settlement")
    events = {}
    for row in s.itertuples():
        require(isinstance(row.source, str) and row.source.startswith("https://") and
                row.adj_factor == 1 and row.last_date < row.date and
                all(np.isfinite(x) and x >= 0 for x in (row.price, row.cash, row.ratio)),
                "Invalid exit terms")
        require(row.effective <= row.date and (pd.isna(row.quote_date) or row.quote_date <= row.date),
                "Settlement information arrived later")
        if row.ratio:
            require(isinstance(row.acquirer, str) and row.acquirer and pd.notna(row.quote_date)
                    and np.isfinite(row.stock_price) and row.stock_price > 0,
                    "Missing acquisition leg")
            require(np.isclose(row.cash + row.ratio * row.stock_price, row.price, rtol=0, atol=.0001),
                    "Unreconciled consideration")
        else:
            require(np.isclose(row.price, row.cash, rtol=0, atol=.0001), "Missing cash amount")
        events[row.symbol] = (row.last_date, row.date, row.price)
    return events


def sleeve(symbol, days, rows, name, basis, rf, fee, event=None, stress="", ledger=None):
    """Fund one symbol until block close. Interest accrues on prior closing cash only."""
    target_mult, horizon = EXITS[name]
    require(len(days) == len(rows) == len(rf) and len(rows) and 0 <= fee < 1 and basis > 0,
            "Bad sleeve inputs")
    cash, qty, paid, interest, count, won, dual = basis, 0., 0., 0., 0, 0, 0
    passive = name == "hold"
    nav, opened, planned = np.zeros((3,len(days)))
    previous, mark, suspended = None, 0., False
    total_pnl = 0.
    for i, day in enumerate(days):
        op, hi, lo, close, atr, flag = rows[i]
        want = bool(i == 0 if passive else previous and previous[1] == 1)
        planned[i] = (nav[i-1] if i else basis) if qty or want else 0.
        interest += cash * rf[i]
        cash *= 1 + rf[i]
        valid = op == op
        if valid and not qty and want:
            start, entry, cost_base = i, op, cash
            qty = cash / (op*(1+fee))
            cash = 0.
            v = 0. if passive else previous[0]
            target, stop = entry + target_mult*v, entry-v
        opened[i] = qty*(op if valid else mark)
        reason = None
        if valid:
            mark = close
            if qty and suspended and not passive:
                price, reason = op, "resumed"
            elif qty and not passive:
                if op <= stop or op >= target:
                    price, reason = op, ("gap_stop" if op <= stop else "gap_target")
                elif lo <= stop and hi >= target:
                    dual += 1
                    price, reason = (target,"both_target") if stress == "target" else (stop,"both_stop")
                elif lo <= stop:
                    price, reason = stop, "stop"
                elif hi >= target:
                    price, reason = target, "target"
                elif i-start+1 >= horizon:
                    price, reason = close, "timeout"
            if qty and reason is None and i == len(days)-1:
                price, reason = close, "end"
        elif qty:
            suspended = True
            if event and day == event[1]:
                price, reason = (0. if stress == "zero_exit" else event[2]), "settlement"
            elif i == len(days)-1:
                price, reason = (0. if stress == "zero_exit" else mark), "unresolved_mark"
        if reason:
            # Fee on both legs, including a conservative liquidation charge on deal terms.
            cash = qty * price * (1-fee)
            pnl = cash - cost_base
            cost = qty*(entry+price)*fee
            paid += cost
            count += 1
            won += int(pnl > 0)
            total_pnl += pnl
            if ledger is not None:
                ledger.append(dict(symbol=symbol, strategy=name, signal=None if passive else days[start-1],
                                   entry_day=days[start], exit_day=day, entry=entry, exit=price, atr=v,
                                   shares=qty, sessions=i-start+1, cost=cost, net_pnl=pnl, reason=reason))
            qty = 0.
        nav[i] = cash + qty * mark
        previous = (atr,flag) if valid and not suspended else None
    require(not qty and np.isclose(nav[-1], basis+interest+total_pnl, rtol=1e-10), "Unbalanced sleeve")
    return nav, planned, opened, np.array([paid,interest,count,won,dual])


def blocks(path, group, events):
    data = pd.read_parquet(path / (group+".parquet"))
    is_annual = group == "historical"
    years = sorted(data.Date.dt.year.unique())
    require(years == [2025] or years == list(range(2008,2025)), "Unexpected evaluation period")
    timing = pd.read_csv(path / "draw.csv")
    for year in years if is_annual else [None]:
        part = data[data.Date.dt.year == year] if is_annual else data
        first, last = (year,year) if is_annual else (years[0],years[-1])
        dates = CAL.sessions_in_range(f"{first}-01-01", f"{last}-12-31")
        days = dates.strftime("%Y-%m-%d").tolist()
        expected = list(timing[timing.year == year].ticker) if is_annual else FIXED
        require(len(expected) == len(set(expected)) == (100 if is_annual else 40) and
                set(part.symbol) == set(expected), "Unexpected universe")
        panels = {}
        for sym, rows in part.groupby("symbol"):
            require(pd.DatetimeIndex(rows.Date).equals(dates) and rows.eligible.nunique() == 1,
                    "Unaligned evaluation panel")
            if not rows.eligible.iloc[0]:
                require(rows.Close.isna().all(), "Unexpected prices in cash sleeve")
                continue
            ohlc = rows[["Open","High","Low","Close"]].to_numpy(float)
            valid = np.isfinite(ohlc).all(axis=1)
            op,hi,lo,c = ohlc[valid].T
            require(np.isnan(ohlc[~valid]).all() and (lo>0).all() and
                    (lo<=np.minimum(op,c)).all() and (hi>=np.maximum(op,c)).all(), "Malformed bars")
            event = events.get(sym)
            if event and days[0] <= event[1] <= days[-1]:
                require(not valid[-1] and event[1] in days and
                        days[np.flatnonzero(valid)[-1]] == event[0], "Wrong deal timing")
            else:
                event = None
            panels[sym] = (dict(hold=np.column_stack([ohlc,np.zeros((len(days),2))])), event)
            for m in ("sniper","rsi"):
                flags = rows[m+"_flag"].to_numpy()
                atr = rows[m+"_atr"].to_numpy()
                require(np.isin(flags[np.isfinite(flags)], [0,1]).all() and
                        np.isfinite(atr[flags==1]).all() and (atr[flags==1]>0).all() and
                        not (flags[~valid]==1).any(), "Invalid trading signal")
                panels[sym][0][m] = np.column_stack([ohlc,atr,flags])
        yield days, len(expected), panels


def portfolio(cohorts, name, rates, bps, stress="", ledger=None, sleeves=None):
    value = CAPITAL
    at = 0
    arrays, totals = [], np.zeros(5)
    for days, slots, panels in cohorts:
        n = len(days)
        pocket = value/slots
        rf = rates[at:at+n]
        at += n
        reserve = (slots-len(panels))*pocket
        nav = reserve*np.cumprod(1+rf)
        totals[1] += nav[-1]-reserve
        planned, invested = np.zeros((2,n))
        for symbol,(series,event) in panels.items():
            eq, prior, opened, sums = sleeve(symbol,days,series[name],name,pocket,rf,bps/10000,
                                            event,stress,ledger)
            nav += eq
            planned += prior
            invested += opened
            totals += sums
            if sleeves is not None:
                sleeves.append(dict(symbol=symbol,start=days[0],strategy=name,initial=pocket,final=eq[-1],
                                    interest=sums[1],cost=sums[0],trades=int(sums[2])))
        weights = planned / np.r_[value,nav[:-1]]
        require((weights >= 0).all() and (weights <= 1+1e-10).all(), "Excess planned allocation")
        arrays.append(np.vstack([nav,np.minimum(weights,1),invested]))
        value = nav[-1]
    require(len(rates)==at and value > 0, "Invalid returns")
    paid,interest,count,won,dual = totals
    nav, weights, invested = np.hstack(arrays)
    return nav, weights, dict(cost=paid,interest=interest,trades=int(count),wins=int(won),
                              dual=int(dual),planned_pct=100*weights.mean())


def run(path, rates_file, events_file, output, group):
    require(sha256(rates_file.read_bytes()).hexdigest() == DGS, "Unexpected cash archive")
    require(sha256(events_file.read_bytes()).hexdigest() == DEALS, "Unexpected settlement archive")
    cohorts = list(blocks(path,group,settlement_table(events_file)))
    days = [day for block,_,_ in cohorts for day in block]
    quotes, rates = zip(*cash_ledger(rates_file,days))
    lagged = np.asarray(rates)
    spy_file = "fixed-SPY.csv" if group == "fixed" and len(cohorts[0][0]) > 260 else "SPY.csv"
    spy = pd.read_csv(path/spy_file,float_precision="round_trip")
    bars = spy[["Open","Close"]].to_numpy(float)
    require(spy.Date.tolist() == days and np.isfinite(bars).all() and (bars>0).all(), "Invalid benchmark")
    totals, annual, trades, curves, boot, sleeves = [], [], [], [], [], []
    years = np.array([int(day[:4]) for day in days])
    for bps, scenario in [(c,"main") for c in COSTS]+[(5,x) for x in ("zero_cash","zero_exit","target")]:
        rf = np.zeros_like(lagged) if scenario == "zero_cash" else lagged
        central = scenario == "main" and bps == 5

        def keep(name, nav, **detail):
            require(np.isfinite(nav).all() and (nav>0).all(), "Invalid equity")
            totals.append(dict(strategy=name,bps=bps,scenario=scenario,**metrics(nav,rf),**detail))
            if not central:
                return
            for y in np.unique(years):
                positions = np.flatnonzero(years == y)
                previous = nav[positions[0]-1] if positions[0] else CAPITAL
                stats = metrics(nav[positions]*CAPITAL/previous,rf[positions])
                annual.append(dict(strategy=name,year=y,**stats))

        base, cost, _ = comparator(bars,np.ones(len(days)),rf,bps/10000)
        idle = CAPITAL*np.cumprod(1+rf)
        keep("spy",base,cost=cost,interest=0.,planned_pct=100.)
        keep("cash",idle,cost=0.,interest=idle[-1]-CAPITAL,planned_pct=0.)
        cols = dict(date=days,spy=base,cash=idle,rf=rf,rate_date=quotes)
        for name in EXITS:
            nav, weights, info = portfolio(cohorts,name,rf,bps,scenario,
                                           trades if central else None,sleeves if central else None)
            cols[name] = nav
            cols[name+"_weight"] = weights
            keep(name,nav,**info)
            if name == "hold":
                continue
            control, cost, accrued = comparator(bars,weights,rf,bps/10000)
            cols[name+"_control"] = control
            keep(name+"_control",control,cost=cost,interest=accrued,planned_pct=100*weights.mean())
            if central:
                for block in (20,5,60):
                    boot.append(dict(strategy=name,**interval(nav,control,block)))
        if central:
            curves = pd.DataFrame(cols)
    out = output / group
    out.mkdir(parents=True)
    for f,data in (("metrics",totals),("years",annual),("trades",trades),("equity",curves),
                   ("bootstrap",boot),("sleeves",sleeves)):
        pd.DataFrame(data).to_csv(out/(f+".csv"),index=False)
    print("complete",out,flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for opt in ("path","rates_file","events_file","output"):
        parser.add_argument(opt,type=Path)
    parser.add_argument("group",choices=("historical","fixed"))
    run(**vars(parser.parse_args()))
