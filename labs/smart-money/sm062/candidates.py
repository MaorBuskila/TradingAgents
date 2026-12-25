import csv, json,gzip,sys
from collections import Counter,defaultdict
from pathlib import Path
from datetime import date,timedelta
BASE=Path(__file__).resolve().parent
sys.path.insert(0,str(BASE.parent/'sm061'))
from selection import M,book,records

def data():
    g=records()
    for m,q,d,k,f,s,b in json.loads(gzip.decompress((BASE/'legacy.json.gz').read_bytes())):
        g[m,q].append((d,k,f,s,b))
    return g,sorted({q for m,q in g})

def cut(q):
    return (date.fromisoformat(q)+timedelta(days=50)).isoformat()

def select(g,quarters):
    for prev,q in zip(quarters,quarters[1:]):
        for m in M:
            a=book(g[m,prev],cut(q))
            b=book(g[m,q],cut(q))
            if a and b:
                picks=sorted((c for c in a.keys() & b.keys() if a[c][0]<b[c][0]),key=lambda c:(-b[c][1],c))
                if picks:
                    c=picks[0]
                    yield m,q,c,a[c],b[c]

if __name__=='__main__':
    codes=Counter(c for m,q,c,a,b in select(*data()))
    lookup={}
    for folder in sys.argv[1:]:
        for f in sorted(Path(folder).glob('20??.tsv')):
            for r in f.read_text().splitlines():
                c,t,n,total=r.split()
                if c in codes and int(n)>=2 and int(n)/int(total)>=.8:
                    lookup[c]=(t,n,total,f.stem)
    with (BASE/'lookup.tsv').open('w') as fp:
        for c,n in codes.most_common():
            print(c,n,*lookup.get(c,['-']*4),sep='\t',file=fp)
