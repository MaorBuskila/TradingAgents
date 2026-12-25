"""Pass pr-management/pr-registry.json from the pinned registry checkout."""
import csv
import json
import sys
from pathlib import Path
from collections import Counter

source = json.loads(Path(sys.argv[1]).read_text())
expected = {p['number']: p for p in source['rows'] if p['priority'] == 'P1'}
with Path(__file__).with_name('ranking.csv').open(newline='') as f:
    rows = list(csv.DictReader(f))
assert len(rows) == len(expected) == 32
assert {int(r['upstream_pr']) for r in rows} == set(expected)
assert rows == sorted(rows, key=lambda r: (int(r['wave']), -int(r['impact']), -int(r['upstream_pr'])))
for i, r in enumerate(rows, 1):
    p = expected[int(r['upstream_pr'])]
    assert int(r['rank']) == i
    assert (r['url'], r['registry_area'], r['registry_state']) == (p['url'], p['category'], p['local_status']), i
    assert set(map(int, r['registry_overlap'].replace(',', ' ').split())) == set(p['related'] or []), i
    assert all(r[k].strip() for k in ('risk', 'acceptance', 'proposed_track', 'dependency_or_scope'))
print(len(rows), Counter(r['wave'] for r in rows), Counter(r['registry_state'] for r in rows))
