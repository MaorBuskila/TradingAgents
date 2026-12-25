"""Offline cross-check on pdftotext -layout exports of the two SEC lists."""
from pathlib import Path
import re
import sys
from breadth import data


def active(path):
    codes=set()
    for line in Path(path).read_text().splitlines():
        match = re.match(r'^\s*([A-Z0-9]{6})\s+([A-Z0-9]{2})\s+([0-9])\b',line)
        if match and not line.rstrip().endswith('DELETED'):
            codes.add(''.join(match.groups()))
    if len(codes)<10000:
        raise ValueError('Incomplete list')
    return codes


if __name__=='__main__':
    a,b = map(active,sys.argv[1:])
    for r in sorted(data()[-1], key=lambda r:r['code']):
        code=r['code']
        if code not in a or code not in b:
            print(code,'only_q3' if code in b else 'only_q2' if code in a else 'unmatched')
