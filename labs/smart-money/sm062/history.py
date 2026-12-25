"""Archive replay for 2013 Q2 to 2021 Q3. Keep versions, never coalesce here."""
import csv
import gzip
import hashlib
import json
import sys
import time
import zipfile
from collections import Counter
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT.parent / "sm061"))
from panel import meta, stream, iso, equity

NAMES = dict(csv.reader((ROOT.parent / "sm061/panel.tsv").read_text().splitlines(), delimiter="\t"))
PERIODS = {str(y)+"-"+d for y in range(2013, 2022)
           for d in ("03-31","06-30","09-30","12-31")
           if "2013-06-30" <= str(y)+"-"+d <= "2021-09-30"}


def load(task):
    cache, url, expected = task
    path = cache / url.split("/")[-1]
    for _ in range(180):
        if path.exists():
            break
        time.sleep(1)
    checksum = hashlib.sha256(path.read_bytes()).hexdigest()
    if expected and expected != checksum:
        raise ValueError(f"Unexpected digest for {url}")
    with zipfile.ZipFile(path) as z:
        data = {k:r for k,r in meta(z).items()
                if r["CIK"] in NAMES and iso(r["PERIODOFREPORT"]) in PERIODS}
        books = {}
        counts, totals = Counter(), Counter()
        if data:
            keys = {k.encode() for k in data}
            with stream(z,"INFOTABLE") as fp:
                cols = fp.readline().decode().strip().split("\t")
                for line in fp:
                    if line[:20] not in keys:
                        continue
                    row = dict(zip(cols,line.decode().rstrip("\n").split("\t")))
                    k = row["ACCESSION_NUMBER"]
                    counts[k] += 1
                    totals[k] += int(row["VALUE"])
                    if equity(row) and int(row["SSHPRNAMT"])>0 and row["CUSIP"]!="000000000":
                        v = books.setdefault(k,{}).setdefault(row["CUSIP"],[0,0])
                        v[0] += int(row["SSHPRNAMT"])
                        v[1] += int(row["VALUE"])
    records = []
    for k,r in data.items():
        q,d = iso(r["PERIODOFREPORT"]),iso(r["FILING_DATE"])
        review = (r["ISCONFIDENTIALOMITTED"]=="Y" or counts[k]!=int(r["TABLEENTRYTOTAL"]) or
                  totals[k]!=int(r["TABLEVALUETOTAL"]) or r["REPORTCALENDARORQUARTER"]!=r["PERIODOFREPORT"] or d<q)
        form = "base" if r["SUBMISSIONTYPE"]=="13F-HR" else r["AMENDMENTTYPE"]
        records.append([r["CIK"],q,d,k,form,"review" if review else "ok",books.get(k,{})])
    return checksum,url,records


def replay(cache, scratch=None):
    pinned = ROOT / "archives.tsv"
    expected = {}
    if pinned.exists():
        expected = {url:sha for sha,url in (line.split() for line in pinned.read_text().splitlines())}
    urls = ["https://www.sec.gov/files/structureddata/data/form-13f-data-sets/"+str(y)+"q"+str(q)+"_form13f.zip"
            for y in range(2013,2022) for q in range(1,5) if (y,q)>=(2013,2)]
    for line in (ROOT.parent / "sec/archives.tsv").read_text().splitlines():
        sha,url = line.split()
        expected[url] = sha
        urls.append(url)
    rows, checks, codes = [], [], set()
    with ProcessPoolExecutor(5) as pool:
        for digest,url,recs in pool.map(load,[(cache,u,expected.get(u)) for u in urls]):
            print(url.split("/")[-1],len(recs),flush=True)
            checks.append(digest+"\t"+url+"\n")
            rows.extend(recs)
            if scratch:
                codes.update(c for r in recs for c in r[-1])
                tmp = scratch.with_suffix(".tmp")
                tmp.write_text("".join(c+"\n" for c in sorted(codes)))
                tmp.replace(scratch)
    assert len(NAMES)==100 and {r[1] for r in rows}==PERIODS
    assert len({r[3] for r in rows})==len(rows)
    pinned.write_text("".join(checks))
    blob = json.dumps(sorted(rows),separators=(",",":")).encode()
    (ROOT/"legacy.json.gz").write_bytes(gzip.compress(blob,mtime=0))


if __name__ == "__main__":
    replay(Path(sys.argv[1]), Path(sys.argv[2]) if len(sys.argv)>2 else None)
