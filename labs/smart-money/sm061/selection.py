from panel import R,QUARTERS
from collections import Counter,defaultdict
from datetime import date,timedelta
import json,gzip
Q=sorted(QUARTERS)
M=dict(x.split('\t',1) for x in (R/'panel.tsv').read_text().splitlines())
def cutoff(i):
    return (date.fromisoformat(Q[i])+timedelta(days=50)).isoformat()


def records():
    groups=defaultdict(list)
    for m,q,d,k,form,status,b in json.loads(gzip.decompress((R/'input.json.gz').read_bytes())):
        groups[m,q].append((d,k,form,status,b))
    return groups


def book(group,d):
    active=[]
    for day,k,form,status,b in group:
        if day>d:
            break
        if status!='ok' or any(e[0]==day for e in group if e[1]!=k):
            return {}
        if form in ('base','RESTATEMENT'):
            active=[b]
        elif form=='NEW HOLDINGS' and active:
            active.append(b)
        else:
            return {}
    out=defaultdict(lambda:[0,0])
    for b in active:
        for c,(n,v) in b.items():
            out[c][0]+=n
            out[c][1]+=v
    return dict(out)


def signals(members=M):
    groups=records()
    for i,q in enumerate(Q):
        net=Counter()
        new=Counter()
        for m in members:
            d=next((t for t,k,f,s,b in groups[m,q] if f=='base' and t<=cutoff(i)),cutoff(i))
            b=book(groups[m,q],d)
            a=book(groups[m,Q[i-1]],d) if i else {}
            ordered=sorted(b,key=lambda c:(-b[c][1],c))
            yield i,m,d,'Top3',ordered[:3]
            yield i,m,d,'Increase',[c for c in ordered if a and c in a and a[c][0]<b[c][0]][:1]
            yield i,m,d,'New',[c for c in ordered if a and c not in a][:1]
            if i:
                u=book(groups[m,Q[i-1]],cutoff(i))
                v=book(groups[m,q],cutoff(i))
                if u and v:
                    new.update(set(v)-set(u))
                    for c in set(u)|set(v):
                        n=v.get(c,[0])[0]-u.get(c,[0])[0]
                        net[c]+=int(n>0)-int(n<0)
        yield i,'pool',cutoff(i),'Net4',sorted(c for c in net if net[c]>=4)
        yield i,'pool',cutoff(i),'Joint3',sorted(c for c in new if new[c]>=3)


if __name__=='__main__':
    from pathlib import Path
    from universe import active
    import sys
    codes=Counter(c for *_,cs in signals() for c in cs)
    for group in (list(M)[:30],list(M)[30:]):
        for *_,cs in signals(group):
            for c in cs: codes.setdefault(c,0)
    symbols={}
    for path in sorted(Path(sys.argv[1]).glob('20??.tsv')):
        for line in path.read_text().splitlines():
            c,t,a,b=line.split()
            if c in codes and int(a)>=2 and int(a)/int(b)>=.8:
                symbols[c]=(t,a,b,path.stem)
    with (R/'mapping.tsv').open('w') as fp:
        for c,n in codes.most_common():
            print(c,n,*symbols.get(c,['-']*4),sep='\t',file=fp)
    with (R/'excluded.tsv').open('w') as fp:
        for q in Q:
            path=Path(sys.argv[2])/(q[:4]+'q'+str(int(q[5:7])//3)+'.txt')
            print(q,','.join(sorted(set(codes)-active(path))),sep='\t',file=fp)
