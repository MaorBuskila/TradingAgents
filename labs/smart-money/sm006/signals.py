import sys
from pathlib import Path
from collections import Counter, defaultdict
from datetime import date, timedelta
ROOT = Path(__file__).resolve().parent
sys.path.insert(0,str(ROOT.parent))
from breadth import SEC, equity, audit, csv, gzip

M = dict(csv.reader((SEC/'managers.tsv').read_text().splitlines(),delimiter='\t'))
F = list(csv.DictReader((SEC/'filings.tsv').read_text().splitlines(),delimiter='\t'))
Q = sorted({f['period'] for f in F})
BOOK = defaultdict(dict)
NAMES = defaultdict(Counter)
with gzip.open(SEC/'holdings.tsv.gz','rt') as fp:
    for r in csv.DictReader(fp,delimiter='\t'):
        if equity(r) and int(r['SSHPRNAMT'])>0:
            c = r['CUSIP']
            NAMES[c][r['NAMEOFISSUER'].upper()]+=1
            v = BOOK[r['ACCESSION_NUMBER']].setdefault(c,[0,0])
            v[0] += int(r['SSHPRNAMT'])
            v[1] += int(r['VALUE'])


def book(m,q,d):
    events=sorted((r for r in F if r['cik']==m and r['period']==q and r['filed']<=d),key=lambda r:r['filed'])
    if not events or len({r['filed'] for r in events})!=len(events) or any(audit(r) for r in events):
        return None
    active=[]
    for r in events:
        if r['form']=='13F-HR' or r['amendment']=='RESTATEMENT':
            active=[r]
        elif active and r['amendment']=='NEW HOLDINGS':
            active.append(r)
        else:
            return None
    b=defaultdict(lambda:[0,0])
    for r in active:
        for c,(n,v) in BOOK[r['accession']].items():
            b[c][0]+=n
            b[c][1]+=v
    return dict(b)


def ordered(b):
    return sorted(b,key=lambda c:(-b[c][1],c))


def events():
    for r in F:
        if r['form']!='13F-HR':
            continue
        m,q,d=r['cik'],r['period'],r['filed']
        i=Q.index(q)
        b=book(m,q,d)
        if not b:
            continue
        a=book(m,Q[i-1],d) if i else None
        yield m,q,d,a,b


if __name__=='__main__':
    counts=Counter()
    for m,q,d,a,b in events():
        counts.update(ordered(b)[:3])
        if a:
            counts.update([c for c in ordered(b) if c not in a][:1])
            counts.update([c for c in ordered(b) if c in a and b[c][0]>a[c][0]][:1])
    for c,n in counts.most_common():
        print(c,n,NAMES[c].most_common(1)[0][0])


def consensus():
    for i,q in enumerate(Q[1:],1):
        day=(date.fromisoformat(q)+timedelta(days=50)).isoformat()
        cnt=Counter()
        valid=0
        for m in M:
            b=book(m,q,day)
            a=book(m,Q[i-1],day)
            if a and b:
                valid+=1
                cnt.update(set(b)-set(a))
        yield q,day,valid,sorted(c for c,n in cnt.items() if n>=3)


def candidates():
    counts=Counter()
    for m,q,d,a,b in events():
        counts.update(ordered(b)[:3])
        if a:
            counts.update([c for c in ordered(b) if c not in a][:1])
            counts.update([c for c in ordered(b) if c in a and b[c][0]>a[c][0]][:2])
    for q,d,n,cs in consensus():
        counts.update(cs)
    for q,d,cs in breadth_candidates():
        counts.update(cs)
    return counts


def breadth_candidates():
    for i,q in enumerate(Q[1:],1):
        day=(date.fromisoformat(q)+timedelta(days=50)).isoformat()
        net=Counter()
        for m in M:
            b=book(m,q,day)
            a=book(m,Q[i-1],day)
            if a and b:
                for c in set(b)|set(a):
                    delta=b.get(c,[0])[0]-a.get(c,[0])[0]
                    net[c]+=int(delta>0)-int(delta<0)
        yield q,day,sorted(c for c in net if net[c]>=4)
