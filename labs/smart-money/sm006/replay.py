"""SM-006 research simulation. Dates are US session labels, end of day."""
from signals import *
from bisect import bisect_right, bisect_left
from datetime import datetime,timezone
import hashlib,json
import numpy as np

INDEX='^SP500TR'
H=(30,90,180,365)
COST=.001
SYMS={c:t for c,t,*rest in csv.reader((ROOT/'symbols.tsv').read_text().splitlines(),delimiter='\t')}
ABSENT={q:set(c.split(',')) for q,h,c in csv.reader((ROOT/'lists.tsv').read_text().splitlines(),delimiter='\t')}


def day(t):
    return datetime.fromtimestamp(t,timezone.utc).date().isoformat()


def prices(folder):
    quotes={}
    hashes={}
    for t in sorted(set(SYMS.values())|{INDEX,'SPY'}):
        path=folder/(t+'.json')
        if not path.exists():
            continue
        raw=path.read_bytes()
        j=json.loads(raw)['chart']['result'][0]
        assert j['meta']['currency']=='USD' and j['meta']['symbol'].upper()==t
        dates=list(map(day,j['timestamp']))
        adj=j['indicators']['adjclose'][0]['adjclose']
        splits=[day(r['date']) for r in j.get('events',{}).get('splits',{}).values()]
        quotes[t]=(dict(zip(dates,adj)),splits)
        hashes[t]=hashlib.sha256(raw).hexdigest()
    days=sorted(quotes[INDEX][0])
    assert len(days)==1250 and days[-1]=='2026-12-24'
    values={t:np.array([p.get(d) or np.nan for d in days]) for t,(p,s) in quotes.items()}
    return days,values,{t:s for t,(p,s) in quotes.items()},hashes


def orders(days,values,splits):
    # Every new base filing expires the previous position, including rejected reports.
    items=[]
    for r in F:
        if r['form']!='13F-HR':
            continue
        m,q,d=r['cik'],r['period'],r['filed']
        b=book(m,q,d)
        i=Q.index(q)
        a=book(m,Q[i-1],d) if i else None
        top=ordered(b)[:3] if b else []
        items.append(('Top3',m,q,d,top))
        new,add,dip=[],[],[]
        if a and b:
            new=[c for c in ordered(b) if c not in a][:1]
            add=[c for c in ordered(b) if c in a and b[c][0]>a[c][0]][:1]
            if add and i>1:
                t=SYMS.get(add[0])
                if t in values:
                    p=values[t]
                    if p[bisect_right(days,q)-1]<p[bisect_right(days,Q[i-1])-1]:
                        dip=add
        for label,cs in [('New',new),('Increase',add),('Dip',dip)]:
            items.append((label,m,q,d,cs))
    for q,d,n,cs in consensus():
        items.append(('Joint3','pool',q,d,cs))
    for q,d,cs in breadth_candidates():
        items.append(('Net4','pool',q,d,cs))
    for label,m,q,d,cs in sorted(items,key=lambda x:x[3]):
        i=Q.index(q)
        picks=[]
        for c in cs:
            t=SYMS.get(c,'')
            why=''
            if c in ABSENT[q] or (label!='Top3' and c in ABSENT[Q[i-1]]):
                why='listing'
            elif not t or t not in values:
                why='no_series'
            elif label!='Top3' and any(Q[i-1]<s<=q for s in splits[t]):
                why='split'
            elif not np.isfinite(values[t][bisect_right(days,d)]):
                why='entry_gap'
            picks.append((c,t,why))
        yield label,m,q,d,picks


def stats(nav,idx):
    r=nav[1:]/nav[:-1]-1
    return [100*(nav[-1]-1),100*(nav[-1]-idx[-1]),100*(nav[-1]**(365.25/1816)-1),
            np.sqrt(252)*r.mean()/r.std(),100*np.min(nav/np.maximum.accumulate(nav)-1)]


def simulate(folder,out):
    days,values,splits,hashes=prices(folder)
    idx=values[INDEX]/values[INDEX][0]
    assert np.isfinite(idx).all()
    paths=defaultdict(list)
    obs=[]
    counts=Counter()
    for label,m,q,d,picks in orders(days,values,splits):
        entry=bisect_right(days,d)
        targets=[]
        for c,t,why in picks:
            rec=[label,m,q,d,days[entry],c,t or '-',why or 'used']
            if not why:
                p=values[t]
                for h in H:
                    end=bisect_left(days,(date.fromisoformat(days[entry])+timedelta(days=h)).isoformat())
                    rec.append(100*(p[end]/p[entry]*(1-COST)**2-idx[end]/idx[entry])
                               if end<len(days) and np.isfinite(p[end]) else None)
            else:
                rec.extend([None]*4)
            obs.append(rec)
            counts[label,why or 'used']+=1
            if why not in ('listing','split'):
                targets.append(t if not why else INDEX)
        paths[label,m].append((entry,targets or [INDEX]))
    curves={}
    paths['Net4Cap','pool']=[(i,ts+[INDEX]*max(0,5-len(ts))) for i,ts in paths['Net4','pool']]
    for key,schedule in paths.items():
        curve=idx.copy()
        for k,(start,symbols) in enumerate(schedule):
            stop=schedule[k+1][0] if k+1<len(schedule) else len(idx)-1
            assert stop>start
            pieces=[]
            for t in symbols:
                part=values[t][start:stop+1].copy()
                if not np.isfinite(part).all():
                    raise ValueError(('internal gap',key,t,days[start],days[stop]))
                part/=part[0]
                if t!=INDEX:
                    part*=1-COST
                    part[-1]*=1-COST
                pieces.append(part)
            curve[start:stop+1]=curve[start]*np.mean(pieces,axis=0)
        curves[key]=curve
    def table(name,header,rows):
        with (out/name).open('w') as fp:
            w=csv.writer(fp,delimiter='\t',lineterminator='\n')
            w.writerow(header.split())
            for row in rows:
                w.writerow(['-' if v is None else round(float(v),6) if isinstance(v,float) else v for v in row])
    table('events.tsv','strategy manager period disclosure_or_cutoff entry cusip ticker flag d30 d90 d180 d365',obs)
    table('sources.tsv','symbol sha256',sorted(hashes.items()))
    header='name total_pct excess_pp cagr_pct sharpe drawdown_pct'
    aggregate={label:np.mean([v for (s,m),v in curves.items() if s==label],axis=0)
               for label in sorted({s for s,m in curves})}
    aggregate[INDEX]=idx
    table('strategies.tsv',header,[[s,*stats(v,idx)] for s,v in sorted(aggregate.items(),key=lambda p:-p[1][-1])])
    table('nav.tsv','date '+' '.join(aggregate),zip(days,*aggregate.values()))
    managers=[]
    for m in M:
        slots=[r for r in obs if r[0]=='Top3' and r[1]==m]
        covered=len({r[2] for r in slots if r[7]=='used'})
        valid=sum(r[7]=='used' for r in slots)
        grade='rank' if covered>=12 and valid>=.8*len(slots) else 'limited'
        managers.append([M[m],*stats(curves['Top3',m],idx),covered,valid,len(slots),grade])
    table('managers.tsv',header+' quarters used slots grade',sorted(managers,key=lambda r:(r[-1]!='rank',-r[1])))
    horizons=[]
    for label in sorted({r[0] for r in obs}):
        for j,h in enumerate(H):
            rec=[r for r in obs if r[0]==label and r[8+j] is not None]
            vals=[r[8+j] for r in rec]
            horizons.append([label,h,len(vals),np.mean(vals),np.median(vals),100*np.mean(np.array(vals)>0)])
    table('horizons.tsv','name calendar_days n mean_pp median_pp beat_pct',horizons)
    diagnostics=[]
    for name in ['Net4','Net4Cap','Joint3']:
        series=aggregate[name]
        seq=paths[name,'pool']
        for k,(i,ts) in enumerate(seq):
            stop=seq[k+1][0] if k+1<len(seq) else len(idx)-1
            diagnostics.append([name,days[i],days[stop],','.join(ts),100*(series[stop]/series[i]-1),
                                100*(idx[stop]/idx[i]-1)])
    table('intervals.tsv','name entry until targets approx_pct index_pct',diagnostics)
    print(counts)
    return obs,curves


if __name__=='__main__':
    simulate(Path(sys.argv[1]),ROOT)
