"""Standalone USD paper ledger. Fractional shares, no broker, no network.

python paper.py init paper.json targets.json
python paper.py close paper.json daily.json
python paper.py target paper.json targets.json
python paper.py status paper.json

Targets use {"asof":"2026-12-24","weights":{"AAPL":0.08},"sectors":{"AAPL":"XLK"}}.
Daily input uses {"asof":"2026-12-28","prices":{"AAPL":200}} with unadjusted
closing prices. Optional "splits" ratios and "dividends" USD per post-split
share apply to existing holdings before fills. Supply each session exactly
once. Never mix adjusted prices with raw positions. No taxes or cash yield.
Caps apply at entry. A gap through a stop can exceed the drawdown objective.
"""
import argparse
import copy
from datetime import date, timedelta
import fcntl
import json
import math
import os
from pathlib import Path
import re
import tempfile

FEE = .001
START = '2026-12-24'
SECTORS = set('XLC XLY XLP XLE XLF XLV XLI XLK XLB XLRE XLU'.split())
# Published full closures https://www.nyse.com/markets/hours-calendars
HOLIDAYS = set("""
2026-12-25 2027-01-01 2027-01-18 2027-02-15 2027-03-26 2027-05-31
2027-06-18 2027-07-05 2027-09-06 2027-11-25 2027-12-24 2028-01-17
2028-02-21 2028-04-14 2028-05-29 2028-06-19 2028-07-04 2028-09-04
2028-11-23 2028-12-25
""".split())


def require(ok, reason):
    if not ok:
        raise ValueError(reason)


def next_session(day):
    d = date.fromisoformat(day)
    while True:
        d += timedelta(days=1)
        require(d.year <= 2028, 'Refresh the NYSE calendar')
        if d.weekday() < 5 and d.isoformat() not in HOLIDAYS:
            return d.isoformat()


def positive(v):
    return type(v) in (float, int) and math.isfinite(v) and v > 0


def target(state, item):
    require(set(item) == {'asof','weights','sectors'}, 'Bad target fields')
    require(item['asof'] == state['asof'], 'Target must use latest close')
    require(state['pending'] is None and not state['locked'], 'Locked or already queued')
    w, sectors = item['weights'], item['sectors']
    require(isinstance(w,dict) and isinstance(sectors,dict) and w.keys()==sectors.keys(), 'Sector coverage')
    require(all(re.fullmatch('[A-Z][A-Z0-9.-]{0,14}',k) and positive(x) and x <= .10
                for k,x in w.items()), 'Ticker or position limit')
    require(math.fsum(w.values()) <= 1 and set(sectors.values()) <= SECTORS, 'Exposure or sector code')
    for sector in set(sectors.values()):
        require(math.fsum(v for k,v in w.items() if sectors[k]==sector) <= .25, 'Sector limit')
    state['pending'] = {**copy.deepcopy(item), 'execute': next_session(state['asof'])}


def rebalance(state, prices):
    pending = state['pending']
    old = state['shares']
    symbols = sorted(set(old) | set(pending['weights']))
    prior = {k:old.get(k,0)*prices[k] for k in symbols}
    gross = state['cash'] + math.fsum(prior.values())
    require(positive(gross), 'Invalid wealth')
    # Solve for post-fee equity to keep even fully invested orders unlevered.
    low, high = 0., gross
    for _ in range(64):
        nav = (low+high)/2
        fees = FEE * math.fsum(abs(nav*pending['weights'].get(k,0)-prior[k]) for k in symbols)
        if nav + fees <= gross:
            low = nav
        else:
            high = nav
    new = {k:low*v/prices[k] for k,v in pending['weights'].items()}
    for k in symbols:
        change = new.get(k,0)-old.get(k,0)
        fee = abs(change)*prices[k]*FEE
        if abs(change)*prices[k]>1e-9:
            state['fills'].append(dict(day=pending['execute'], ticker=k, units=change,
                                       price=prices[k], fee=fee, signal=pending['asof']))
    cash = gross - math.fsum(new[k]*prices[k]+abs(new[k]-old.get(k,0))*prices[k]*FEE for k in new)
    cash -= math.fsum(v*FEE for k,v in prior.items() if k not in new)
    require(cash>=-1e-7, 'Negative cash')
    state.update(cash=max(0.,cash), shares=new, pending=None)


def close(state, data):
    require({'asof','prices'} <= set(data) <= {'asof','prices','splits','dividends'}, 'Bad daily fields')
    day, prices = data['asof'], data['prices']
    require(day == next_session(state['asof']), 'Session skipped or replayed')
    shares = state['shares']
    pending = state['pending']
    names = set(shares)
    if pending is not None:
        require(pending['execute']==day, 'Stale target')
        names.update(pending['weights'])
    require(isinstance(prices,dict) and set(prices)>=names and all(positive(p) for p in prices.values()),
            'Missing or invalid USD close')
    for action in ('splits','dividends'):
        changes = data.get(action,{})
        require(isinstance(changes,dict) and changes.keys()<=shares.keys()
                and all(positive(v) for v in changes.values()), 'Bad corporate action')
    for k in shares:
        shares[k] *= data.get('splits',{}).get(k,1)
        state['cash'] += shares[k]*data.get('dividends',{}).get(k,0)
    if pending is not None:
        rebalance(state,prices)
    nav = state['cash']+math.fsum(prices[k]*q for k,q in state['shares'].items())
    require(positive(nav), 'Invalid NAV')
    peak = max(nav,state['peak'])
    dd = 1-nav/peak
    state.update(asof=day, nav=nav, peak=peak, drawdown=dd, max_drawdown=max(dd,state['max_drawdown']))
    if dd >= .20-1e-12 and not state['locked']:
        target(state,dict(asof=day,weights={},sectors={}))
        state['locked']=True


def replay(events):
    s=dict(mode='paper-only', currency='USD', asof=START, nav=100000., cash=100000.,
           peak=100000., drawdown=0., max_drawdown=0., locked=False, shares={}, pending=None, fills=[])
    require(events and events[0]['op']=='init', 'No initial event')
    for i,e in enumerate(events):
        op=e['op']
        require(op=='init' if i==0 else op in ('target','close'), 'Bad event')
        (close if op=='close' else target)(s,e['input'])
    return dict(revision=len(events), state=s, events=events)


def update(path,op,item=None):
    """Serialize updates on a dedicated local directory. Commit one complete revision."""
    path=Path(path)
    fd=os.open(path.parent,os.O_DIRECTORY)
    temp=None
    try:
        fcntl.flock(fd,fcntl.LOCK_EX)
        require(not path.is_symlink(), 'Ledger path must be a regular file')
        if op=='init':
            require(not path.exists(), 'Refusing to replace ledger')
            events=[]
        else:
            stored=json.loads(path.read_text())
            events=stored['events']
            require(replay(events)==stored,'Ledger mismatch')
            if op=='status':
                return stored
        revised=replay(events+[dict(op=op,input=item)])
        with tempfile.NamedTemporaryFile(mode='w',dir=path.parent,delete=False) as f:
            temp=Path(f.name)
            json.dump(revised,f,indent=2,allow_nan=False)
            f.write('\n')
            f.flush()
            os.fsync(f.fileno())
        os.replace(temp,path)
        os.fsync(fd)
        return revised
    finally:
        if temp is not None:
            temp.unlink(missing_ok=True)
        os.close(fd)


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__,formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('op',choices=('init','target','close','status'))
    parser.add_argument('ledger',type=Path)
    parser.add_argument('input',type=Path,nargs='?')
    args=parser.parse_args()
    if (args.op=='status') != (args.input is None):
        parser.error('Supply one input file for init, target and close only')
    result=update(args.ledger,args.op,json.loads(args.input.read_text()) if args.input else None)
    print(json.dumps(result['state'],indent=2))
