"""Append complete public daily closes to one local simulation, no broker."""
import sys,json,subprocess
from pathlib import Path
from datetime import datetime,timedelta,timezone
from zoneinfo import ZoneInfo
from concurrent.futures import ThreadPoolExecutor
from paper import update,require,next_session

NY=ZoneInfo('America/New_York')
def day(ts):
    return datetime.fromtimestamp(ts,NY).date().isoformat()

def get(t):
    url='https://query1.finance.yahoo.com/v8/finance/chart/'+t+'?range=3mo&interval=1d&events=div%2Csplits'
    doc=json.loads(subprocess.check_output(['curl','--max-time','35','-fsSL','-A','Mozilla/5.0',url]))
    j=doc['chart']['result'][0]
    require(j['meta']['currency']=='USD' and j['meta']['symbol']==t,'Invalid quote identity')
    return j

def item(state,date,quotes):
    out=dict(asof=date,prices={},splits={},dividends={})
    names=set(state['shares'])|set((state['pending'] or {}).get('weights',{}))
    for t in sorted(names):
        src=quotes[t]
        events=src.get('events',{})
        require(not set(events)-{'splits','dividends'},'Unknown event')
        prices=dict(zip(map(day,src['timestamp']),src['indicators']['quote'][0]['close']))
        require(date in prices and prices[date] is not None,'Missing close '+t+' '+date)
        out['prices'][t]=prices[date]
        # Yahoo history can back-adjust raw closes after a split. Stop if replaying over one.
        for a in events.get('splits',{}).values():
            require(day(a['date'])<=date,'Review later split before catch-up')
            if day(a['date'])==date and t in state['shares']:
                out['splits'][t]=a['numerator']/a['denominator']
        for a in events.get('dividends',{}).values():
            if day(a['date'])==date and t in state['shares']:
                out['dividends'][t]=out['dividends'].get(t,0)+a['amount']
    return out

def mark(path,now):
    state=update(path,'status')['state']
    last=(now.astimezone(NY)-timedelta(hours=18)).date().isoformat()
    if next_session(state['asof'])>last:return state
    names=sorted(set(state['shares'])|set((state['pending'] or {}).get('weights',{})))
    with ThreadPoolExecutor(3) as pool:
        quotes=dict(zip(names,pool.map(get,names)))
    while next_session(state['asof'])<=last:
        row=item(state,next_session(state['asof']),quotes)
        state=update(path,'close',row)['state']
    return state

if __name__=='__main__':
    print(json.dumps(mark(Path(sys.argv[1]),datetime.now(timezone.utc)),indent=2))
