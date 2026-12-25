"""Reconstruct the 2026-12-26 sector sensitivity snapshot (not vintage GICS).

Use explicit S&P 500 sectors first. Else use approximate Nasdaq categories for
the same ticker. Ticker changes, reclassifications and non-US ADRs can distort
the comparison. Never use this mapping to construct trades. Mutable upstream
snapshots may change. This directory includes the exact TSV used in this run.
"""
import csv
import hashlib
import io
import re
import subprocess
from pathlib import Path

GICS = 'https://raw.githubusercontent.com/datasets/s-and-p-500-companies/main/data/constituents.csv'
NASDAQ = 'https://raw.githubusercontent.com/zyhe16/top-us-stock-tickers/main/data/v2/tickers.csv'
SECTOR = {
    'Information Technology':'XLK', 'Technology':'XLK',
    'Communication Services':'XLC', 'Telecommunications':'XLC',
    'Financials':'XLF', 'Finance':'XLF',
    'Materials':'XLB', 'Basic Materials':'XLB',
    'Industrials':'XLI', 'Energy':'XLE', 'Consumer Discretionary':'XLY',
    'Consumer Staples':'XLP', 'Real Estate':'XLRE', 'Utilities':'XLU',
    'Health Care':'XLV',
}


def entries(url):
    data = subprocess.check_output(['curl', '-fsSL', '--max-time', '40', url])
    print(url, hashlib.sha256(data).hexdigest())
    return csv.DictReader(io.StringIO(data.decode('utf-8-sig')))


def symbol(s):
    return s.strip().upper().replace('.', '-').replace('/', '-')


if __name__ == '__main__':
    mapping = {}
    for row in entries(NASDAQ):
        t = symbol(row['symbol'])
        s = row['sector']
        if s in SECTOR and re.fullmatch(r'[A-Z]{1,6}(-[A-Z])?', t):
            mapping[t] = SECTOR[s]
    for row in entries(GICS):
        mapping[symbol(row['Symbol'])] = SECTOR[row['GICS Sector']]
    assert len(mapping) > 5000 and set(mapping.values()) == set(SECTOR.values())
    assert mapping['META'] == 'XLC' and mapping['NVDA'] == 'XLK'
    Path(__file__).with_name('sectors.tsv').write_text(
        ''.join(f'{ticker}\t{sector}\n' for ticker, sector in sorted(mapping.items())))
