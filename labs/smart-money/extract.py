"""Filter SEC archives without expanding the full information tables to disk."""
import csv
import gzip
import hashlib
import io
import sys
import zipfile
from pathlib import Path


def extract(path, out, ids):
    with zipfile.ZipFile(path) as z:
        def stream(table):
            return z.open(next(n for n in z.namelist() if n.upper().endswith(table+'.TSV')))

        def records(table):
            with io.TextIOWrapper(stream(table), encoding='utf-8-sig') as data:
                yield from csv.DictReader(data, delimiter='\t', quoting=csv.QUOTE_NONE)

        selected = {r['ACCESSION_NUMBER']: r for r in records('SUBMISSION')
                    if r['CIK'] in ids and r['SUBMISSIONTYPE'] in ('13F-HR', '13F-HR/A')}
        for table in ('COVERPAGE', 'SUMMARYPAGE'):
            for r in records(table):
                if r['ACCESSION_NUMBER'] in selected:
                    selected[r['ACCESSION_NUMBER']].update(r)
        keys = {k.encode() for k in selected}
        with stream('INFOTABLE') as src, gzip.open(out/'rows.gz', 'wb', compresslevel=2) as dst:
            dst.write(src.readline())
            for line in src:
                if line[:20] in keys:
                    dst.write(line)
        fields = ('ACCESSION_NUMBER FILING_DATE CIK PERIODOFREPORT SUBMISSIONTYPE '
                  'FILINGMANAGER_NAME AMENDMENTTYPE TABLEENTRYTOTAL TABLEVALUETOTAL '
                  'ISCONFIDENTIALOMITTED REPORTCALENDARORQUARTER').split()
        with (out/'reports').open('w') as fp:
            writer = csv.DictWriter(fp, fields, extrasaction='ignore', delimiter='\t')
            writer.writeheader()
            writer.writerows(selected.values())
        (out/'digest').write_text(hashlib.sha256(path.read_bytes()).hexdigest())


if __name__ == '__main__':
    cache = Path(sys.argv[1])
    ids = {s.zfill(10) for s in (cache/'ids').read_text().split()}
    for path in sorted(cache.glob('*.zip')):
        out = cache/path.stem
        out.mkdir(exist_ok=True)
        if not (out/'digest').exists():
            print(path, flush=True)
            extract(path, out, ids)
