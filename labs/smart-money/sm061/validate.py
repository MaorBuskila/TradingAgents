from selection import *
from bisect import bisect_right
from datetime import datetime,timezone
from pathlib import Path
import numpy as np
import csv,sys,hashlib
import mc

IDX='^SP500TR'
MODES=('base','strip','technical','sector')
SECTOR=dict(r.split('\t') for r in (R/'sectors.tsv').read_text().splitlines())
T={c:t for c,n,t,*_ in csv.reader((R/'mapping.tsv').read_text().splitlines(),delimiter='\t')}
ABS={q:set(a.split(',')) for q,a in csv.reader((R/'excluded.tsv').read_text().splitlines(),delimiter='\t')}
FEE=.001
BASE=['Top3','Increase','New','Dip','Joint3','Net4','Net4Cap']
def save(path,header,rows):
    with (R/path).open('w') as fp:
        w=csv.writer(fp,delimiter='\t',lineterminator='\n')
        w.writerow(header.split())
        for r in rows:
            w.writerow([round(float(x),7) if isinstance(x,float) else x for x in r])


def dateof(ts):
    return datetime.fromtimestamp(ts,timezone.utc).date().isoformat()


def load_prices(folder):
    data={}
    splits={}
    hashes=[]
    for t in sorted(set(T.values())|set(SECTOR.values())|{IDX,'SPY'}):
        path=folder/(t+'.json')
        if not path.exists(): continue
        raw=path.read_bytes()
        j=json.loads(raw)['chart']['result'][0]
        assert j['meta']['currency']=='USD' and j['meta']['symbol'].upper()==t
        ts=list(map(dateof,j['timestamp']))
        data[t]=dict(zip(ts,j['indicators']['adjclose'][0]['adjclose']))
        splits[t]=[dateof(v['date']) for v in j.get('events',{}).get('splits',{}).values()]
        hashes.append((t,hashlib.sha256(raw).hexdigest(),len(ts)))
    dates=sorted(data[IDX])
    assert len(dates)==1250 and dates[-1]=='2026-12-24'
    vals={t:np.array([p.get(d) or np.nan for d in dates],float) for t,p in data.items()}
    save('quotes.tsv','symbol sha256 bars',hashes)
    return dates,vals,splits


def technical(p,j):
    if j<50: return False
    x=p[j-50:j]
    if not np.isfinite(x).all():return False
    dif=np.diff(x[-15:])
    strength=np.maximum(0,dif).sum()/max(1e-12,abs(dif).sum())
    return x[-1]>x.mean() and .4<=strength<=.7


def schedule(days,vals,splits,blocked=(),members=M,write=False):
    plans=defaultdict(list)
    log=[]
    for i,m,d,label,codes in signals(members):
        entry=bisect_right(days,d)
        picks=[]
        for c in codes:
            t=T[c]
            flag='ok'
            if c in ABS[Q[i]] or (label!='Top3' and c in ABS[Q[i-1]]):
                flag='listing'
            elif (m,Q[i],c) in blocked or c=="G11196105" or t not in vals or not np.isfinite(vals[t][entry]) or t in {'PARA'}:
                flag='gap'
            elif label!='Top3' and any(Q[i-1]<s<=Q[i] for s in splits[t]):
                flag='split'
            log.append((m,i,Q[i],d,days[entry],label,c,t,flag))
            if flag not in ('listing','split'):
                picks.append(t if flag=='ok' else IDX)
        plans[label,m].append((entry,picks or [IDX]))
        if label=='Net4':
            plans['Net4Cap',m].append((entry,picks+[IDX]*max(0,5-len(picks))))
        if label=='Increase':
            dip=[t for t in picks if i>1 and t!=IDX and
                 vals[t][bisect_right(days,Q[i])-1]<vals[t][bisect_right(days,Q[i-1])-1]]
            plans['Dip',m].append((entry,dip or [IDX]))
    if write: save('ledger.tsv','manager i period public_or_cutoff trade strategy cusip ticker status',log)
    return plans,log


def curve(plan,vals,mode):
    nav=vals[IDX]/vals[IDX][0]
    for k,(j,picks) in enumerate(plan):
        stop=plan[k+1][0] if k+1<len(plan) else len(nav)-1
        assert stop>j
        paths=[]
        for t in picks:
            if mode=='strip' and t in {'GEV','NVDA','AMD'}: t=IDX
            if mode=='technical' and not technical(vals[t],j): t=IDX
            if mode=='sector': t=SECTOR.get(t,IDX)
            x=vals[t][j:stop+1].copy()
            if not np.isfinite(x).all():
                # Halt if there is a hole instead of silently selecting future survivors.
                raise ValueError(('quote gap',t,j,stop))
            x/=x[0]
            if t!=IDX:
                x*=1-FEE
                x[-1]*=1-FEE
            paths.append(x)
        nav[j:stop+1]=nav[j]*np.mean(paths,axis=0)
    return nav


def risk(nav,idx):
    stock=.7*(1-FEE)
    cash=.30
    peak=1.
    stops=0
    actions=[]
    out=[1.]
    land=0
    resume=1.
    pending=''
    for j in range(1,len(nav)):
        stock*=nav[j]/nav[j-1]
        if pending=='exit':
            cash+=stock*(1-FEE)
            stock=0
            stops+=1
            land=j
            actions.append(('exit',j))
        elif pending=='enter':
            stock=.35*cash*(1-FEE)
            cash*=.65
            resume=stock+cash
            actions.append(('enter',j))
        pending=''
        value=stock+cash
        peak=max(peak,value)
        out.append(value)
        if stock and (value<=peak*.72 or value<=(peak if not stops else resume)*.8):
            pending='exit'
        elif not stock and stops==1 and j>=land+63 and j>=199 and value>peak*.72 and idx[j]>idx[j-199:j+1].mean():
            pending='enter'
    out[-1]-=stock*FEE
    return np.array(out),actions


def metrics(a,b):
    r=np.diff(a)/a[:-1]
    return [100*(a[-1]-1),100*(a[-1]-b[-1]),100*min(a/np.maximum.accumulate(a)-1),
            np.sqrt(252)*r.mean()/r.std() if r.std()>0 else 0.]


def walk(days,idx,series,plans,label):
    marks=[bisect_right(days,cutoff(i)) for i in range(len(Q))]
    result=idx.copy()
    control=idx.copy()
    picks=[]
    for i in range(8,len(Q)):
        j=marks[i]
        end=marks[i+1] if i+1<len(Q) else len(days)-1
        begin=marks[i-8]-1
        score={}
        for m,v in series.items():
            n=sum(any(t!=IDX for t in ts) for hit,ts in plans[label,m] if begin<hit<j)
            if n>=4:
                score[m]=v[j-1]/v[begin]-1
        chosen=sorted(score,key=lambda m:(-score[m],m))[:10]
        assert len(chosen)==10
        for group,dst in [(chosen,result),(list(series),control)]:
            x=np.mean([series[m][j:end+1]/series[m][j] for m in group],axis=0)
            x*=1-FEE
            x[-1]*=1-FEE
            dst[j:end+1]=dst[j]*x
        picks.append([label,days[begin],days[j-1],days[j],days[end],len(score),','.join(chosen)])
    return result,control,picks


def main(folder):
    days,vals,splits=load_prices(folder)
    idx=vals[IDX]/vals[IDX][0]
    blocked={tuple(r[:3]) for r in list(csv.reader((R/"outliers.tsv").read_text().splitlines(),delimiter="\t"))[1:]}
    plans,log=schedule(days,vals,splits,blocked,write=True)
    baskets={'Index':idx}
    for group,keys in [('original',list(M)[:30]),('added',list(M)[30:])]:
        sub,_=schedule(days,vals,splits,blocked,keys)
        for label in ['Joint3','Net4','Net4Cap']:
            baskets[label+'_'+group]=curve(sub[label,'pool'],vals,'base')
    ranked=[]
    select=[]
    triggers=[]
    audits=[]
    for label in BASE:
        managers=list(M) if (label,'pool') not in plans else ['pool']
        for mode in MODES:
            series={m:curve(plans[label,m],vals,mode) for m in managers}
            name=label+'_'+mode
            baskets[name]=np.mean(list(series.values()),axis=0)
            if mode!='base': continue
            baskets[label+'_risk'],acts=risk(baskets[name],idx)
            triggers.extend([label,a,days[j]] for a,j in acts)
            if len(managers)>1:
                for group,keys in [('original',managers[:30]),('added',managers[30:])]:
                    baskets[label+'_'+group]=np.mean([series[m] for m in keys],axis=0)
            if label in ('Top3','Increase'):
                strategy,control,chosen=walk(days,idx,series,plans,label)
                baskets[label+'_walk']=strategy
                baskets[label+'_control']=control
                select.extend(chosen)
                start=bisect_right(days,cutoff(8))
                for key,v in [('selected',strategy),('all',control)]:
                    a=v[start:]/v[start-1]
                    b=idx[start:]/idx[start-1]
                    # Include the day before execution as starting wealth for the holdout.
                    a=np.r_[1.,a]
                    b=np.r_[1.,b]
                    audits.append([label,key,days[start],*metrics(a,b),*mc.run(a,b).values()])
            if label=='Top3':
                for m,v in series.items():
                    slots=[r for r in log if r[0]==m and r[5]==label]
                    used=[r for r in slots if r[-1]=='ok']
                    n=len(set(r[1] for r in used))
                    grade='rank' if n>=12 and len(used)>=.8*len(slots) else 'limited'
                    ranked.append([m,M[m],grade,n,len(used),len(slots),*metrics(v,idx)])
    header='total_pp excess_pp dd_pct sharpe'
    save('ranks.tsv','cik name grade cycles priced slots '+header,sorted(ranked,key=lambda r:(r[2]!='rank',-r[6])))
    save('walk.tsv','label train_start through entry end eligible cik',select)
    save('holdout.tsv','label group start '+header+' low high p breach',audits)
    save('stops.tsv','strategy action day',triggers)
    save('daily.tsv','day '+' '.join(baskets),zip(days,*baskets.values()))
    stats=[]
    for k,v in baskets.items():
        b=baskets.get(k.split('_')[0]+'_sector',idx)
        tail=v[days.index('2025-12-31')]
        stats.append([k,*metrics(v,idx),*mc.run(v,idx).values(),100*(v[-1]-b[-1]),100*(v[-1]/tail-1)])
    save('results.tsv','name '+header+' low high p breach sector_pp ytd',stats)
    print(len(stats),len(log),Counter(r[-1] for r in log))


if __name__=='__main__':
    main(Path(sys.argv[1]))
