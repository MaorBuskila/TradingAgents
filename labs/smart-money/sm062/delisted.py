"""US adjusted-close supplements for unpriced 13F selections.

Download only gap candidates and verify the provider's raw close against
SEC quantity/value observations for the SAME CUSIP. Symbols alone are
insufficient. No continuation values, merger estimates or carry-forward.
Stock Analysis daily historical 'a' is adjusted close and 'c' is close.
Coverage can include other quote outages as well as delistings.
Usage: python -B delisted.py <cache> --fetch
The checked-in manifest fixes the list of requested identities. Provider
revisions may change the resulting TSV hashes. Checks use multiple quarter-end
anchors as a retrospective quality filter and are not an investment signal.
"""
from bisect import bisect_right
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from hashlib import sha256
from pathlib import Path
from statistics import median
import csv
import gzip
import json
import math
import re
import subprocess
import sys
import time

ROOT = Path(__file__).resolve().parent
URL = 'https://api.stockanalysis.com/api/symbol/s/{}/history?range=5Y&period=Daily'


def references(paths):
    observations = defaultdict(lambda: defaultdict(list))
    for path in paths:
        for _, q, filed, _, _, status, positions in json.loads(gzip.decompress(path.read_bytes())):
            if status != 'ok':
                continue
            for cusip, (n, amount) in positions.items():
                if n > 0 and amount > 0:
                    observations[cusip][q].append(amount * (1000 if filed < '2023-01-03' else 1) / n)
    return {c: {q: median(v) for q, v in quarters.items()} for c, quarters in observations.items()}


def parse(raw):
    data = json.loads(raw)
    if data.get('status') != 200:
        return {}
    series = {}
    for item in data['data']:
        day = item['t']
        if not '2013-01-01' <= day <= '2026-12-24':
            continue
        date.fromisoformat(day)
        if day in series:
            raise ValueError('duplicate date')
        close, adjusted = float(item['c']), float(item['a'])
        if not all(math.isfinite(v) and v > 0 for v in [close, adjusted]):
            raise ValueError('nonpositive quote')
        series[day] = (close, adjusted)
    return series


def verify(series, quarters):
    days = sorted(series)
    matched, checked = 0, 0
    for q, ref in sorted(quarters.items()):
        j = bisect_right(days, q) - 1
        if j < 0 or (date.fromisoformat(q) - date.fromisoformat(days[j])).days > 5:
            continue
        checked += 1
        if abs(series[days[j]][0] / ref - 1) <= .025:
            matched += 1
    return matched, checked


def recover(folder, ticker, fetch):
    if not re.fullmatch(r'[A-Z]{1,6}(-[A-Z])?', ticker):
        return {}
    path = folder/'raw'/f'{ticker}.json'
    try:
        if fetch and not path.is_file():
            time.sleep(.25)
            blob = subprocess.check_output(['curl', '-A', 'Mozilla/5.0', '-fsSL', '--max-time', '30', URL.format(ticker)])
            path.write_bytes(blob)
        return parse(path.read_bytes())
    except (ValueError, TypeError, OSError, subprocess.SubprocessError, KeyError):
        return {}


def build(folder, fetch=False, additional=None):
    prior = ROOT.parent/'sm061'
    candidates = defaultdict(set)
    for row in csv.DictReader((prior/'ledger.tsv').read_text().splitlines(), delimiter='\t'):
        if row['status'] == 'gap' and row['ticker'] != '-':
            candidates[row['ticker']].add(row['cusip'])
    inputs = [prior/'input.json.gz', ROOT/'legacy.json.gz']
    manifest = ROOT/'delisted.tsv'
    if manifest.is_file():
        for row in csv.DictReader(manifest.read_text().splitlines(),delimiter='\t'):
            candidates[row['ticker']].add(row['cusip'])
    if additional:
        for line in additional.read_text().splitlines():
            ticker, cusip = line.split()
            candidates[ticker].add(cusip)
    obs = references(inputs)
    (folder/'raw').mkdir(exist_ok=True, parents=True)
    rows = []
    with ThreadPoolExecutor(max_workers=5) as pool:
        ticks = sorted(candidates)
        for ticker, series in zip(ticks, pool.map(lambda t: recover(folder,t,fetch),ticks)):
            path = folder/f'{ticker}.tsv'
            options = []
            for c in sorted(candidates[ticker]):
                hits, tested = verify(series, obs.get(c,{}))
                if hits >= 2 and hits >= .8 * tested:
                    options.append(c)
            for c in sorted(candidates[ticker]):
                hits, tested = verify(series, obs.get(c,{}))
                status = 'ok' if options == [c] else 'unverified' if series else 'unavailable'
                digest = '-'
                if status == 'ok':
                    body = ''.join(f'{d}\t{series[d][1]}\n' for d in sorted(series)).encode()
                    temp = path.with_suffix('.part')
                    temp.write_bytes(body)
                    temp.replace(path)
                    digest = sha256(body).hexdigest()
                rows.append([ticker,c,status,min(series,default='-'),max(series,default='-'),len(series),hits,tested,digest])
    with manifest.with_suffix('.tmp').open('w') as fp:
        w=csv.writer(fp,delimiter='\t',lineterminator='\n')
        w.writerow('ticker cusip status start end rows matched checked sha256'.split())
        w.writerows(rows)
    manifest.with_suffix('.tmp').replace(manifest)
    print('Verified:',sum(r[2]=='ok' for r in rows),'of',len(rows))


if __name__ == '__main__':
    build(Path(sys.argv[1]), '--fetch' in sys.argv, Path(sys.argv[3]) if len(sys.argv)>3 else None)
