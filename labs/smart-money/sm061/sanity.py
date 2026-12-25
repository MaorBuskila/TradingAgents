from validate import *
from functools import lru_cache
@lru_cache(None)
def raw(folder,t):
    return json.loads((folder/(t+".json")).read_bytes())["chart"]["result"][0]
def check(folder):
    days,vals,splits=load_prices(folder)
    plans,ledger=schedule(days,vals,splits)
    src=records()
    chosen={(c,t) for m,i,q,d,day,label,c,t,flag in ledger if flag=='ok'}
    errors=Counter()
    flags=set()
    examples={}
    for m,i,q,d,day,label,c,t,flag in ledger:
        if flag!='ok' or m=='pool' or i==0: continue
        n,v=book(src[m,q],d)[c]
        j=raw(folder,t)
        quotes=dict(zip(map(dateof,j['timestamp']),j['indicators']['quote'][0]['close']))
        last=quotes.get(days[bisect_right(days,q)-1])
        if not last:continue
        for s in j.get('events',{}).get('splits',{}).values():
            if dayof(s['date'])>q:last*=s['numerator']/s['denominator']
        ratio=v/n/last
        if not any(.70<x*ratio<1.3 for x in (.001,1,1000)):
            flags.add((m,q,c,t,ratio))
            errors[t]+=1
            examples[t]=(c,round(ratio,4),j['meta'].get('longName'))
    save('outliers.tsv','cik period code ticker price_ratio',sorted(flags))
    print(len(chosen),[(k,v,examples[k]) for k,v in errors.most_common()])
dayof=dateof
if __name__=='__main__':check(Path(sys.argv[1]))
