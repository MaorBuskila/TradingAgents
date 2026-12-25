"""Rebuild the frozen SEC cohort in a dedicated scratch cache."""
import csv
import gzip
import hashlib
import json
import os
import re
import xml.etree.ElementTree as ET
import sys
import time
import urllib.request
from collections import defaultdict
from datetime import datetime
from decimal import Decimal
from pathlib import Path

from extract import extract

SEC = Path(__file__).resolve().parent / 'sec'
END = '2026-12-25'
QUARTERS = {str(y)+'-'+d for y in range(2021, 2027)
            for d in ('03-31','06-30','09-30','12-31')
            if '2021-12-31' <= str(y)+'-'+d <= '2026-09-30'}


def download(url, path):
    if path.exists():
        return
    time.sleep(0.6)
    req = urllib.request.Request(url, headers={'User-Agent': os.environ['SEC_USER_AGENT']})
    with urllib.request.urlopen(req, timeout=180) as response:
        data = response.read()
    tmp = path.with_suffix('.part')
    tmp.write_bytes(data)
    tmp.replace(path)


def iso(day):
    return datetime.strptime(day, '%d-%b-%Y').date().isoformat()


def confirm(cache, key, r, values):
    """Check raw disclosure when a large native-unit or row mismatch is found."""
    path = cache/'xml'/(key+'.txt')
    path.parent.mkdir(exist_ok=True)
    url = f"https://www.sec.gov/Archives/edgar/data/{int(r[0])}/{key.replace('-', '')}/{key}.txt"
    download(url, path)
    raw = path.read_bytes()
    docs = [ET.fromstring(x.strip()) for x in re.findall(rb'<XML>(.*?)</XML>', raw, re.S)]
    entries = docs[0].findtext('.//{*}tableEntryTotal')
    value = docs[0].findtext('.//{*}tableValueTotal')
    observed = [Decimal(el.text) for doc in docs[1:] for el in doc.findall('.//{*}value')]
    if (entries, value) != (r[5], r[6]) or sorted(observed) != sorted(values):
        raise ValueError(('source mismatch', key))
    return hashlib.sha256(raw).hexdigest()


def build(cache, output):
    cache.mkdir(parents=True, exist_ok=True)
    output.mkdir(parents=True, exist_ok=True)
    ids = dict(csv.reader((SEC/'managers.tsv').read_text().splitlines(), delimiter='\t'))
    expected = {}
    for cik in ids:
        source = cache/(cik+'.json')
        download('https://data.sec.gov/submissions/CIK'+cik+'.json', source)
        data = json.loads(source.read_text())
        if data['cik'] != cik:
            raise ValueError(cik)
        rec = data['filings']['recent']
        for i, form in enumerate(rec['form']):
            period, day = rec['reportDate'][i], rec['filingDate'][i]
            if form in ('13F-HR','13F-HR/A') and day <= END and period in QUARTERS:
                expected[rec['accessionNumber'][i]] = (cik, period, day, form)

    reports, totals, holdings = {}, defaultdict(list), []
    for digest, url in csv.reader((SEC/'archives.tsv').read_text().splitlines(), delimiter='\t'):
        archive = cache/url.split('/')[-1]
        download(url, archive)
        if hashlib.sha256(archive.read_bytes()).hexdigest() != digest:
            raise ValueError('Archive changed: '+url)
        folder = cache/archive.stem
        folder.mkdir(exist_ok=True)
        if not (folder/'digest').exists() or (folder/'digest').read_text() != digest:
            extract(archive, folder, set(ids))
        with (folder/'reports').open() as fp:
            for r in csv.DictReader(fp, delimiter='\t'):
                if r['CIK'] not in ids:
                    continue
                key = r['ACCESSION_NUMBER']
                period = iso(r['PERIODOFREPORT'])
                if period not in QUARTERS:
                    continue
                fact = (r['CIK'], period, iso(r['FILING_DATE']), r['SUBMISSIONTYPE'])
                if expected.get(key) != fact or key in reports or iso(r['REPORTCALENDARORQUARTER']) != period:
                    raise ValueError((key, fact, expected.get(key)))
                reports[key] = [*fact, r['AMENDMENTTYPE'], r['TABLEENTRYTOTAL'],
                                r['TABLEVALUETOTAL'], r['ISCONFIDENTIALOMITTED'], archive.name]
        with gzip.open(folder/'rows.gz','rt') as fp:
            for r in csv.DictReader(fp, delimiter='\t', quoting=csv.QUOTE_NONE):
                key = r['ACCESSION_NUMBER']
                if key not in reports:
                    continue
                totals[key].append(Decimal(r['VALUE']))
                holdings.append([key]+[r[k] for k in COLUMNS[1:]])
    if reports.keys() != expected.keys():
        raise ValueError(('missing', expected.keys()-reports.keys()))
    base = [(r[0], r[1]) for r in reports.values() if r[3]=='13F-HR']
    if len(ids)!=30 or len(base)!=600 or set(base)!={(c,q) for c in ids for q in QUARTERS}:
        raise ValueError('Incomplete base grid')
    audit = []
    for key, r in sorted(reports.items()):
        delta = sum(totals[key])-Decimal(r[6])
        rows = len(totals[key])
        digest = ''
        if rows != int(r[5]) or abs(delta) > 100:
            digest = confirm(cache, key, r, totals[key])
        flag = 'REVIEW' if delta or digest or r[7]=='Y' else 'MATCH'
        audit.append([key, *r, delta, rows, flag, digest or '-'])
    with (output/'filings.tsv').open('w') as fp:
        writer = csv.writer(fp, delimiter='\t', lineterminator='\n')
        writer.writerow('accession cik period filed form amendment entries value confidential archive value_delta observed_rows status raw_sha256'.split())
        writer.writerows(audit)
    body = ('\t'.join(COLUMNS)+'\n'+''.join('\t'.join(r)+'\n' for r in sorted(holdings))).encode()
    (output/'holdings.tsv.gz').write_bytes(gzip.compress(body, mtime=0))
    print(len(reports), len(holdings), 'value discrepancies', sum(bool(r[10]) for r in audit))


COLUMNS = 'ACCESSION_NUMBER INFOTABLE_SK NAMEOFISSUER TITLEOFCLASS CUSIP VALUE SSHPRNAMT SSHPRNAMTTYPE PUTCALL INVESTMENTDISCRETION OTHERMANAGER'.split()

if __name__ == '__main__':
    build(Path(sys.argv[1]), Path(sys.argv[2]))
