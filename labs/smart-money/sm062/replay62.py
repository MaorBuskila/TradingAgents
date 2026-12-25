"""Historical manager selection, simple momentum and risk controls."""
from candidates import *
from datetime import datetime,timezone
from bisect import bisect_right
import hashlib
import numpy as np
import mc
SECT=dict(line.split() for line in (BASE.parent/'sm061/sectors.tsv').read_text().splitlines())
SYMBOL={r[0]:r[2] for r in csv.reader((BASE/'lookup.tsv').read_text().splitlines(),delimiter='\t')}
IDX='^SP500TR'
COST=.001

def table(name,header,rows):
    with (BASE/name).open('w') as fp:
        w=csv.writer(fp,delimiter='\t',lineterminator='\n')
        w.writerow(header.split())
        for row in rows:w.writerow([round(float(z),7) if isinstance(z,float) else z for z in row])

def dt(t):
    return datetime.fromtimestamp(t,timezone.utc).date().isoformat()

def load(folder,alt):
    series={}
    close={}
    splits={}
    manifests=[]
    for t in sorted(set(SYMBOL.values())|set(SECT.values())|{IDX,'SPY'}):
        f=folder/(t+'.json')
        if not f.exists():continue
        raw=f.read_bytes()
        j=json.loads(raw)['chart']['result'][0]
        assert j['meta']['currency']=='USD' and j['meta']['symbol'].upper()==t
        days=list(map(dt,j['timestamp']))
        series[t]=dict(zip(days,j['indicators']['adjclose'][0]['adjclose']))
        close[t]=dict(zip(days,j['indicators']['quote'][0]['close']))
        splits[t]=[(dt(z['date']),z['numerator']/z['denominator']) for z in j.get('events',{}).get('splits',{}).values()]
        manifests.append([t,hashlib.sha256(raw).hexdigest(),len(days)])
    for r in csv.DictReader((BASE/'delisted.tsv').read_text().splitlines(),delimiter='\t'):
        if r['status']!='ok':continue
        path=alt/(r['ticker']+'.tsv')
        assert hashlib.sha256(path.read_bytes()).hexdigest()==r['sha256']
        series[r['cusip']]={d:float(p) for d,p in csv.reader(path.read_text().splitlines(),delimiter='\t')}
    dates=sorted(series[IDX])
    assert dates[0]<='2012-01-04' and dates[-1]=='2026-12-24'
    prices={k:np.array([x.get(d) or np.nan for d in dates],float) for k,x in series.items()}
    table('sources.tsv','ticker hash bars',manifests)
    return dates,prices,close,splits

def weights(tickers,capped):
    if not tickers:return {}
    w={t:n/len(tickers) for t,n in sorted(Counter(tickers).items())}
    if capped:
        w={t:min(v,.10) for t,v in w.items() if t in SECT}
        sums=Counter()
        for t,v in w.items():sums[SECT[t]]+=v
        w={t:round(v*min(1,.25/sums[SECT[t]])-1e-11,10) for t,v in w.items()}
    return w

def piece(p,j,k,penalty=0):
    a=p[j:k+1].copy()
    assert np.isfinite(a[0]) and a[0]>0
    a/=a[0]
    bad=np.where(~np.isfinite(a)|(a<=0))[0]
    if len(bad):
        first=bad[0]
        a[first:]=a[first-1]*(1-penalty)
    return a

def mix(w,assets,fee=COST):
    path=np.ones_like(next(iter(assets.values())))
    for t,a in w.items():path+=a*(assets[t]-1)
    path*=1-fee*sum(w.values())
    path[-1]-=fee*sum(a*assets[t][-1] for t,a in w.items())
    return path

def protect(nav):
    # Liquidate next close, lock for the rest of the experiment.
    dd=1-nav/np.maximum.accumulate(nav)
    hits=np.where(dd>=.20-1e-12)[0]
    a=nav.copy()
    if len(hits) and hits[0]+1<len(nav):
        stop=hits[0]+1
        a[stop:]=a[stop]*(1-COST)
        return a,stop
    return a,None

def choose(hist,active):
    scores={}
    for m in active:
        z=[h.get(m) for h in hist[-8:]]
        if sum(v is not None for v in z)>=4:
            scores[m]=np.prod([v if v is not None else 1 for v in z])
    return sorted(scores,key=lambda m:(-scores[m],m))[:10]

def run(folder,alt):
    dates,p,raw,splits=load(folder,alt)
    g,qs=data()
    assert len(qs)==54
    cand={(q,m):(c,a,b) for m,q,c,a,b in select(g,qs)}
    marks=[bisect_right(dates,cut(q)) for q in qs]
    log=[]; orders=[]; seen=[]; history=[]; runs=defaultdict(list)
    for i,q in enumerate(qs[1:],1):
        j=marks[i]
        k=marks[i+1] if i+1<len(qs) else len(dates)-1
        pick={}; assets={'cash':np.ones(k-j+1)}
        stress=dict(assets)
        for m in M:
            if (q,m) not in cand:continue
            c,a,b=cand[q,m]
            t=SYMBOL[c]
            key=t
            flag='primary'
            end=dates[bisect_right(dates,q)-1]
            if t in ('PARA','-') or c=='G11196105' or t not in p or not np.isfinite(p[t][j]):
                flag='gap'
            elif any(qs[i-1]<s<=q for s,r in splits[t]):
                flag='split'
            else:
                ref=raw[t].get(end)
                if ref:
                    ref*=np.prod([r for s,r in splits[t] if s>q])
                    ratio=b[1]/b[0]/ref if ref else 0
                    if not any(.70<ratio*f<1.30 for f in [.001,1,1000]):
                        flag='identity'
                else:flag='gap'
            if flag in ('gap','identity') and c in p and np.isfinite(p[c][j]):
                key=c
                flag='fallback'
            if flag in ('primary','fallback'):
                pick[m]=t
                assets[t]=piece(p[key],j,k)
                stress[t]=piece(p[key],j,k,.50)
                if not np.all(np.isfinite(p[key][j:k+1])):flag+='_truncated'
            log.append([q,cut(q),dates[j],m,c,t,flag])
        # Score prior cycles through the last completed session, never today's execution.
        if history:
            hist=history[-1]
            for m,t in prevpick.items():
                hist[m]=prevassets[t][-2]*(1-COST)**2
        chosen=choose(history,pick) if i>=9 else []
        history.append({})
        prevpick,prevassets=pick,assets
        names=[pick[m] for m in chosen]
        limited=weights(names,True)
        for label,w in [('all',weights(list(pick.values()),False)),('dynamic',weights(names,False)),('capped',limited)]:
            runs[label].append(mix(w,assets))
        paper={t:round(w*.7,10) for t,w in limited.items()}
        runs['allocation70'].append(mix(paper,assets))
        runs['half'].append(mix({t:w*.5 for t,w in limited.items()},assets))
        runs['stress'].append(mix(limited,stress))
        runs['higher_cost'].append(mix(limited,assets,.0025))
        ranks={s:p[s][j-22]/p[s][j-253] for s in sorted(set(SECT.values()))
               if np.isfinite(p[s][j-253]) and np.isfinite(p[s][j-22])}
        winners=sorted(ranks,key=lambda s:-ranks[s])[:3]
        mom={t:piece(p[t],j,k) for t in winners}
        runs['momentum'].append(mix(weights(winners,False),mom))
        orders.append([q,dates[j],len(pick),len(chosen),','.join(chosen) or '-',','.join(winners),sum(limited.values()),json.dumps(limited,sort_keys=True)])
        seen.append([q,sum(bool(book(g[m,q],cut(q))) for m in M),len(pick)])
    table('evidence.tsv','quarter cutoff entry cik cusip ticker flag',log)
    table('allocation.tsv','quarter entry available selected managers momentum invested weights',orders)
    table('coverage.tsv','quarter eligible priced_increases',seen)
    out=[]
    for start in [1,9]:
        first=marks[start]
        d=dates[first-1:]
        ref=p[IDX][first-1:]/p[IDX][first-1]
        assert np.isfinite(ref).all()
        paths={'index':ref,'spy':p['SPY'][first-1:]/p['SPY'][first-1]}
        for name,parts in runs.items():
            if start==1 and name!='all':continue
            a=np.ones(len(d))
            for off,path in enumerate(parts[start-1:],start):
                z=marks[off]-first+1
                a[z:z+len(path)]=a[z]*path
            paths[name]=a
        if start==9:
            paths['guarded'],stop=protect(paths['allocation70'])
            print('cash lock',d[stop] if stop else 'none')
            table('nav.tsv','date '+' '.join(paths),zip(d,*paths.values()))
        for name,v in paths.items():
            ret=np.diff(v)/v[:-1]
            b=mc.run(v,ref)
            out.append([name,d[1],d[-1],100*(v[-1]-1),100*(v[-1]-ref[-1]),100*np.min(v/np.maximum.accumulate(v)-1),np.sqrt(252)*ret.mean()/ret.std(),b['breach'],b['p']])
    table('results.tsv','name from through total excess dd sharpe breach p',out)
    print(Counter(r[-1] for r in log))
    print(orders[-1])
    (BASE/'targets.json').write_text(json.dumps(dict(asof=dates[-1],weights=paper,sectors={t:SECT[t] for t in paper}),indent=2)+'\n')

if __name__=='__main__':run(Path(sys.argv[1]),Path(sys.argv[2]))
