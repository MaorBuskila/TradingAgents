"""Select by first reporting quarter only. Raw input is the SM004 ZIP cache."""
from pathlib import Path
import csv,zipfile,io,sys,gzip,hashlib
from collections import Counter
R=Path(__file__).resolve().parent
sys.path.insert(0,str(R.parent))
from collect import QUARTERS,iso
from breadth import equity
def stream(z,name):
    return z.open(next(k for k in z.namelist() if k.upper().endswith(name+'.TSV')))
def rows(z,name):
    with io.TextIOWrapper(stream(z,name),encoding='utf-8-sig') as fp:
        yield from csv.DictReader(fp,delimiter='\t',quoting=csv.QUOTE_NONE)
def meta(z):
    subs={r['ACCESSION_NUMBER']:r for r in rows(z,'SUBMISSION') if r['SUBMISSIONTYPE'] in ('13F-HR','13F-HR/A')}
    for tab in ['COVERPAGE','SUMMARYPAGE']:
        for r in rows(z,tab):
            if r['ACCESSION_NUMBER'] in subs:
                subs[r['ACCESSION_NUMBER']].update(r)
    return subs
def sample(cache):
    old=dict(csv.reader((R.parent/'sec/managers.tsv').read_text().splitlines(),delimiter='\t'))
    with zipfile.ZipFile(cache/'2022q1_form13f.zip') as z:
        first=meta(z)
    options=[r for r in first.values() if r['CIK'] not in old and r['PERIODOFREPORT']=='31-DEC-2021' and r['SUBMISSIONTYPE']=='13F-HR' and iso(r['FILING_DATE'])<='2022-02-19' and 15<=int(r['TABLEENTRYTOTAL'] or 0)<=65 and 0<int(r['TABLEVALUETOTAL'] or 0)<=100000000 and r['ISCONFIDENTIALOMITTED']!='Y']
    for r in sorted(options,key=lambda r:(-int(r['TABLEVALUETOTAL']),r['CIK'])):
        old[r['CIK']]=r['FILINGMANAGER_NAME']
        if len(old)==100: break
    assert len(old)==100
    return old

def process(cache):
    names=sample(cache)
    with (R/'panel.tsv').open('w') as fp:
        for m,v in names.items():print(m,v,sep='\t',file=fp)
    for line in (R.parent/'sec/archives.tsv').read_text().splitlines():
        digest,url=line.split()
        path=cache/url.split('/')[-1]
        assert hashlib.sha256(path.read_bytes()).hexdigest()==digest
        print(path,flush=True)
        with zipfile.ZipFile(path) as z:
            data={k:r for k,r in meta(z).items() if r['CIK'] in names and iso(r['PERIODOFREPORT']) in QUARTERS}
            keys={k.encode() for k in data}
            counts=Counter()
            totals=Counter()
            books={}
            with stream(z,'INFOTABLE') as fp:
                cols=fp.readline().decode().strip().split('\t')
                for line in fp:
                    if line[:20] not in keys:continue
                    row=dict(zip(cols,line.decode().rstrip('\n').split('\t')))
                    k=row['ACCESSION_NUMBER']
                    counts[k]+=1
                    totals[k]+=int(row['VALUE'])
                    if equity(row) and int(row['SSHPRNAMT'])>0 and row['CUSIP']!='000000000':
                        v=books.setdefault(k,{}).setdefault(row['CUSIP'],[0,0])
                        v[0]+=int(row['SSHPRNAMT'])
                        v[1]+=int(row['VALUE'])
        for k,r in data.items():
            reason='review' if (r['ISCONFIDENTIALOMITTED']=='Y' or counts[k]!=int(r['TABLEENTRYTOTAL']) or totals[k]!=int(r['TABLEVALUETOTAL']) or r['REPORTCALENDARORQUARTER']!=r['PERIODOFREPORT']) else 'ok'
            yield [r['CIK'],iso(r['PERIODOFREPORT']),iso(r['FILING_DATE']),k,r['AMENDMENTTYPE'] if r['SUBMISSIONTYPE']!='13F-HR' else 'base',reason,books.get(k,{})]

if __name__=='__main__':
    import json
    result=sorted(process(Path(sys.argv[1])))
    (R/'input.json.gz').write_bytes(gzip.compress(json.dumps(result,separators=(',',':')).encode(),mtime=0))
