"""Offline SM-006.3. No paper ledger or trading hooks."""
import csv
import hashlib
import json
import sys
from collections import Counter, defaultdict
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent
OLD = ROOT.parent / 'sm062'
sys.path.insert(0, str(OLD))
from candidates import M, book, cut, data
from replay62 import IDX, SECT, SYMBOL, dt, mix, piece, mc


def rows(path):
    return list(csv.DictReader(path.read_text().splitlines(), delimiter='\t'))


def save(name, header, values):
    with (ROOT / name).open('w') as f:
        out = csv.writer(f, delimiter='\t', lineterminator='\n')
        out.writerow(header.split())
        out.writerows(values)


def quotes(folder, days):
    adj, raw, splits = {}, {}, {}
    for row in rows(OLD / 'sources.tsv'):
        t = row['ticker']
        buf = (folder / (t + '.json')).read_bytes()
        if hashlib.sha256(buf).hexdigest() != row['hash']:
            raise ValueError(t)
        j = json.loads(buf)['chart']['result'][0]
        d = list(map(dt, j['timestamp']))
        x = dict(zip(d, j['indicators']['adjclose'][0]['adjclose']))
        adj[t] = np.array([x.get(day) or np.nan for day in days])
        raw[t] = dict(zip(d, j['indicators']['quote'][0]['close']))
        splits[t] = [(dt(z['date']), z['numerator']/z['denominator'])
                     for z in j.get('events', {}).get('splits', {}).values()]
    return adj, raw, splits


def signal(before, after, value, total):
    if after <= before or after * 10 < before * 11 or total <= 0:
        return None
    # Value of incremental shares at quarter end, as fraction of filtered book.
    size = value * (after - before) / (after * total)
    return size if size >= .0025 else None


def votes(groups, prev, q):
    by_id = defaultdict(list)
    paired = 0
    for m in M:
        a, b = (book(groups[m, period], cut(q)) for period in (prev, q))
        if not a or not b:
            continue
        paired += 1
        total = sum(v for n, v in b.values())
        for c, (n, v) in b.items():
            old = a.get(c, (0,))[0]
            size = signal(old, n, v, total)
            if size:
                by_id[c].append((m, old, n, v, size))
    return paired, {c: records for c, records in by_id.items() if len(records) >= 2}


def eligible(t, c, records, prev, q, j, market):
    adj, raw, splits = market
    if t not in adj or t not in SECT or t == 'PARA' or c == 'G11196105':
        return 'coverage'
    if any(prev < day <= q for day, _ in splits[t]):
        return 'split'
    if not np.isfinite(adj[t][j]) or adj[t][j] <= 0:
        return 'entry'
    days = [day for day in raw[t] if day <= q]
    if not days or not raw[t][max(days)]:
        return 'quote'
    ref = raw[t][max(days)] * np.prod([r for d, r in splits[t] if d > q])
    for _, _, n, v, _ in records:
        if not any(.7 < v / n / ref * scale < 1.3 for scale in (.001, 1, 1000)):
            return 'identity'
    return 'ok'


def build(pool, sectors):
    # One slot per issuer, at most four slots in a sector. Never fill with weaker singletons.
    selected, counts, seen = {}, Counter(), set()
    for c, t, rec in sorted(pool, key=lambda x: (-len(x[2]), -sum(r[4] for r in x[2]), x[0])):
        issuer = c[:6]
        if issuer in seen or t in selected or counts[sectors[t]] >= 4:
            continue
        selected[t] = (c, rec)
        counts[sectors[t]] += 1
        seen.add(issuer)
        if len(selected) == 20:
            break
    return selected


def run(folder):
    baseline = rows(OLD / 'nav.tsv')
    days = [r['date'] for r in baseline]
    paths = {s: np.array([float(r[s]) for r in baseline]) for s in ('index', 'allocation70')}
    market = quotes(folder, days)
    adj = market[0]
    groups, qs = data()
    orders = [r for r in rows(OLD / 'allocation.tsv') if r['entry'] >= days[0]]
    history, detail, audit = [], [], []
    for name in ('consensus', 'matched', 'stress'):
        paths[name] = np.ones(len(days))
    for i, row in enumerate(orders):
        q = row['quarter']
        prev = qs[qs.index(q)-1]
        j = days.index(row['entry'])
        k = days.index(orders[i+1]['entry']) if i+1 < len(orders) else len(days)-1
        assert days[j-1] <= cut(q) < days[j]
        paired, candidates = votes(groups, prev, q)
        pool, reasons = [], Counter()
        for c, rec in candidates.items():
            t = SYMBOL.get(c)
            reason = eligible(t, c, rec, prev, q, j, market)
            reasons[reason] += 1
            if reason == 'ok':
                pool.append((c, t, rec))
        picks = build(pool, SECT)
        w = dict.fromkeys(picks, .035)
        assets = {'cash': np.ones(k-j+1)}
        stress = dict(assets)
        for t, (c, rec) in picks.items():
            assets[t] = piece(adj[t], j, k)
            stress[t] = piece(adj[t], j, k, .5)
            if not np.array_equal(assets[t], stress[t]):
                reasons['truncated'] += 1
            history.append((q, days[j], t, SECT[t], len(rec), sum(r[1]==0 for r in rec), w[t]))
            if i == len(orders)-1:
                for m, old, n, v, size in rec:
                    detail.append((t, m, M[m], old, n, round(size*100, 4)))
        audit.append((q, paired, len(candidates), len(pool), len(w), round(sum(w.values()), 4),
                      *(reasons[x] for x in ('coverage','split','entry','quote','identity','truncated'))))
        for name, weights, values in [('consensus', w, assets), ('stress', w, stress),
                                      ('matched', {IDX: sum(w.values())}, {IDX: piece(adj[IDX], j, k)})]:
            paths[name][j:k+1] = paths[name][j] * mix(weights, values)
    save('holdings.tsv','quarter entry ticker sector managers new weight',history)
    save('latest.tsv','ticker cik manager previous current increment_pct_book',detail)
    save('audit.tsv','quarter paired shared priced selected invested coverage split entry quote identity truncated',audit)
    stats = []
    for start in (0, days.index('2022-05-23')-1):
        for name, nav in paths.items():
            a = nav[start:]/nav[start]
            assert np.all(np.isfinite(a)) and np.min(a)>0
            dd = 1 - np.min(a/np.maximum.accumulate(a))
            stats.append([days[start], days[-1], name, round((a[-1]-1)*100, 3), round(dd*100, 3)])
        print(days[start], 'vs matched', mc.run(paths['consensus'][start:],paths['matched'][start:]))
    save('results.tsv','base end series return_pct max_dd_pct',stats)


if __name__ == '__main__':
    run(Path(sys.argv[1]))
