"""Apply the frozen comparison criteria and keep diagnostics separate."""
import argparse
import json
from pathlib import Path

import numpy as np
import pandas as pd

from replay_v2245 import blocks, comparator, metrics, portfolio, require, settlement_table


def assess(results, bootstrap, strategy):
    def get(which, bps):
        rows = results.loc[(results.strategy == which) & (results.bps == bps)
                           & (results.scenario == "main")]
        require(len(rows) == 1, "Missing or duplicate scenario")
        return rows.iloc[0]

    def pair(bps):
        return get(strategy,bps), get(strategy+"_control",bps)

    a,b = pair(5)
    c,d = pair(10)
    ci = bootstrap[(bootstrap.strategy == strategy) & (bootstrap.block == 20)]
    require(len(ci) == 1 and int(ci.iloc[0]["count"]) == 10000, "Wrong bootstrap")
    row = ci.iloc[0]
    values = [a.return_pct,b.return_pct,c.return_pct,d.return_pct,a.sharpe,b.sharpe,
              a.drawdown_pct,b.drawdown_pct,row.low_pp,row.high_pp]
    valid = bool(np.isfinite(values).all() and row.high_pp >= row.low_pp)
    checks = dict(finite=valid, positive_5bp=bool(a.return_pct > b.return_pct),
                  better_sharpe=bool(a.sharpe > b.sharpe),
                  drawdown_at_least_as_good=bool(a.drawdown_pct >= b.drawdown_pct),
                  positive_10bp=bool(c.return_pct > d.return_pct), lower_bound_positive=bool(row.low_pp>0))
    return dict(checks=checks, passes=all(checks.values()),
                spread_5bp_pp=float(a.return_pct-b.return_pct), spread_10bp_pp=float(c.return_pct-d.return_pct))


def run(folder, events):
    out = {}
    for group in ("historical","fixed"):
        destination = folder/group
        results = pd.read_csv(destination/"metrics.csv")
        boot = pd.read_csv(destination/"bootstrap.csv")
        out[group] = {s:assess(results,boot,s) for s in ("sniper","rsi")}
    held = list(blocks(folder/"tape","historical",settlement_table(events)))
    require(len(held) == 1 and held[0][0][0].startswith("2025-"), "Need the 2025 primary sample")
    days,count,panels = held[0]
    rf = pd.read_csv(folder/"historical/equity.csv",float_precision="round_trip").rf.to_numpy()
    spy = pd.read_csv(folder/"tape/SPY.csv",float_precision="round_trip")[["Open","Close"]].to_numpy()
    checks = []
    # These sensitivities cannot change the promotion rule or original results.
    for drop in [(), ("FTV",), ("KHC",), ("FTV","KHC")]:
        part = [(days,count,{s:x for s,x in panels.items() if s not in drop})]
        for name in ("sniper","rsi"):
            nav,w,info = portfolio(part,name,rf,5)
            ctl,_,_ = comparator(spy,w,rf,.0005)
            m,b = metrics(nav,rf), metrics(ctl,rf)
            if not drop:
                require(np.isclose(out["historical"][name]["spread_5bp_pp"],m["return_pct"]-b["return_pct"]),
                        "Could not reproduce baseline")
            checks.append(dict(cash_instead=",".join(drop) or "none",strategy=name,
                               control_pct=b["return_pct"],spread_pp=m["return_pct"]-b["return_pct"],
                               **m,**info))
    pd.DataFrame(checks).to_csv(folder/"sensitivity.csv",index=False)
    out["primary"] = "historical.sniper"
    (folder/"decision.json").write_text(json.dumps(out,indent=2,allow_nan=False)+"\n")
    return out


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("folder",type=Path)
    p.add_argument("events",type=Path)
    print(json.dumps(run(**vars(p.parse_args())),indent=2))
