"""SM-005. Retrospective Q3 2026 filing breadth, not order flow."""
import csv
import gzip
import re
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent
SEC = ROOT/'sec'
PERIODS = ('2026-06-30','2026-09-30')
END = '2026-12-25'


def audit(f):
    reasons = []
    if int(f['entries']) != int(f['observed_rows']):
        reasons.append('rows')
    if int(f['value_delta']):
        reasons.append('sum')
    if f['confidential']=='Y':
        reasons.append('confidential')
    return '+'.join(reasons)


def eligible(filings, managers):
    good, rejected = {}, {}
    for cik in managers:
        dates = []
        for period in PERIODS:
            group = sorted((r for r in filings if r['cik']==cik and r['period']==period
                            and r['filed']<=END), key=lambda r:r['filed'])
            if not group or len({r['filed'] for r in group}) != len(group):
                rejected[cik] = 'missing/ambiguous'
                break
            active = []
            for r in group:
                if (not active and r['form']=='13F-HR') or r['amendment']=='RESTATEMENT':
                    active = [r]
                elif active and r['amendment']=='NEW HOLDINGS':
                    active.append(r)
                else:
                    raise ValueError(r)
            errors = [audit(r) for r in active if audit(r)]
            if errors:
                rejected[cik] = period+' '+','.join(errors)
                break
            dates.append([r['accession'] for r in active])
        else:
            good[cik] = dates
    return good, rejected


def equity(r):
    return (r['SSHPRNAMTTYPE']=='SH' and not r['PUTCALL']
            and re.fullmatch('[A-Z0-9]{9}',r['CUSIP'])
            and not re.search(r'ETF|ISHARES|SPDR|VANGUARD|EXCHANGE TRADED|FUNDVANTAGE',r['NAMEOFISSUER'].upper())
            and not re.search('UNIT|COM UT |PFD|W EXP',r['TITLEOFCLASS'].upper())
            and r['TITLEOFCLASS'].upper().startswith(('COM','CL ','CLASS','ORD','SHS','SPON',
                'CAP STK','ADR','ADS','NY REGISTRY','N Y REGISTRY','NAMEN AKT','SUB VTG',
                'REGISTERED SHS','AMERICAN DEPOSIT','SER A GCI','SER C GCI')))


def data():
    managers = dict(csv.reader((SEC/'managers.tsv').read_text().splitlines(), delimiter='\t'))
    filings = list(csv.DictReader((SEC/'filings.tsv').read_text().splitlines(),delimiter='\t'))
    good, rejected = eligible(filings,managers)
    lookup = {a:(c,i) for c,dates in good.items() for i,keys in enumerate(dates) for a in keys}
    positions = defaultdict(Counter)
    names = defaultdict(Counter)
    with gzip.open(SEC/'holdings.tsv.gz','rt') as fp:
        for r in csv.DictReader(fp, delimiter='\t'):
            if r['ACCESSION_NUMBER'] not in lookup or not equity(r):
                continue
            cik,i = lookup[r['ACCESSION_NUMBER']]
            code = r['CUSIP']
            n = int(r['SSHPRNAMT'])
            if n>0:
                positions[code][cik,i] += n
                names[code][r['NAMEOFISSUER'].upper()] += 1
    result = []
    for code,p in positions.items():
        pairs = {c:(p[c,0],p[c,1]) for c in good if p[c,0] or p[c,1]}
        up = sum(b>a for a,b in pairs.values())
        down = sum(b<a for a,b in pairs.values())
        new = sum(a==0 for a,b in pairs.values())
        exits = sum(b==0 for a,b in pairs.values())
        result.append(dict(code=code,name=names[code].most_common(1)[0][0],
                           net=up-down,up=up,down=down,new=new,exits=exits,pairs=pairs))
    return managers,filings,good,rejected,result


def ranks(rows):
    return [sorted((r for r in rows if r['net']*sign>0),
                   key=lambda r:(-sign*r['net'],-r[field],r['code']))[:20]
            for sign,field in [(1,'up'),(-1,'down')]] + [
        sorted((r for r in rows if r['new']>=2),key=lambda r:(-r['new'],-r['net'],r['code']))]


if __name__=='__main__':
    m,f,g,x,rows=data()
    print(len(rows),x)
    for group in ranks(rows):
        print(len(group))
        for r in group:
            print(*(v for k,v in r.items() if k!='pairs'))


def classify(rows):
    blocked = dict(line.split() for line in (ROOT/'exceptions.txt').read_text().splitlines())
    blocked.update(dict.fromkeys(['781846209','22788C105','44951W106','624756102'],'split_review'))
    for r in rows:
        r['reason']=blocked.get(r['code'],'')
    return [r for r in rows if not r['reason']]
