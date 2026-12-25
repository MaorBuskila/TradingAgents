import csv
import gzip
import unittest
from collections import Counter, defaultdict
from decimal import Decimal

from collect import SEC, QUARTERS, END


class FrozenSEC(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        with (SEC/'filings.tsv').open() as fp:
            cls.filings = list(csv.DictReader(fp, delimiter='\t'))
        cls.rows = defaultdict(list)
        with gzip.open(SEC/'holdings.tsv.gz', 'rt') as fp:
            for r in csv.DictReader(fp, delimiter='\t', quoting=csv.QUOTE_NONE):
                cls.rows[r['ACCESSION_NUMBER']].append(r)

    def test_grid(self):
        managers = dict(csv.reader((SEC/'managers.tsv').read_text().splitlines(), delimiter='\t'))
        self.assertEqual(len(managers), 30)
        grid = Counter((f['cik'], f['period']) for f in self.filings if f['form']=='13F-HR')
        self.assertEqual(grid, Counter((c,q) for c in managers for q in QUARTERS))
        self.assertEqual(len(grid), 600)

    def test_versions(self):
        self.assertEqual(Counter(f['amendment'] for f in self.filings),
                         {'':600, 'NEW HOLDINGS':69, 'RESTATEMENT':14})
        self.assertEqual(len({f['accession'] for f in self.filings}), 683)
        self.assertTrue(all(f['period'] <= f['filed'] <= END for f in self.filings))

    def test_reconciliation(self):
        self.assertEqual(set(self.rows), {f['accession'] for f in self.filings})
        self.assertEqual(sum(map(len,self.rows.values())), 38422)
        for f in self.filings:
            rows = self.rows[f['accession']]
            self.assertEqual(len(rows), int(f['observed_rows']))
            self.assertEqual(len({r['INFOTABLE_SK'] for r in rows}), len(rows))
            delta = sum(Decimal(r['VALUE']) for r in rows)-Decimal(f['value'])
            self.assertEqual(delta, Decimal(f['value_delta']))
            if delta or len(rows)!=int(f['entries']) or f['confidential']=='Y':
                self.assertEqual(f['status'], 'REVIEW')
        self.assertEqual(sum(f['status']=='REVIEW' for f in self.filings), 73)
        self.assertEqual(sum(len(f['raw_sha256'])==64 for f in self.filings), 8)

    def test_coatue_archive_against_excerpt(self):
        for accession, msft, nvda in [('0000919574-26-005478',2936409,6055197),
                                      ('0000919574-26-007862',6458119,6252100)]:
            counts = Counter()
            for row in self.rows[accession]:
                if not row['PUTCALL'] and row['SSHPRNAMTTYPE']=='SH':
                    counts[row['CUSIP']] += int(row['SSHPRNAMT'])
            self.assertEqual((counts['594918104'],counts['67066G104']), (msft,nvda))
