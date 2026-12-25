import unittest
from delisted import parse, verify, ROOT, csv


class RecoveryTests(unittest.TestCase):
    def test_no_symbol_only_match(self):
        observations = {'2022-03-31': 5, '2022-06-30': 6}
        self.assertEqual(verify({'2026-01-01': (5,5)}, observations), (0,0))
        self.assertEqual(verify({'2022-03-31': (25,5)}, observations), (0,1))

    def test_use_adjusted_but_validate_close(self):
        history = parse('{"status":200,"data":[{"t":"2022-12-30","c":120,"a":117}]}')
        self.assertEqual(verify(history,{'2022-12-31':120}), (1,1))
        self.assertEqual(history['2022-12-30'][1],117)
        self.assertEqual(verify(history,{'2023-03-31':120}), (0,0))

    def test_bad_quotes(self):
        with self.assertRaises(ValueError):
            parse('{"status":200,"data":[{"t":"2022-01-10","c":200,"a":0}]}')

    def test_manifest(self):
        approved=set()
        for row in csv.DictReader((ROOT/'delisted.tsv').read_text().splitlines(), delimiter='\t'):
            if row['status'] == 'ok':
                self.assertNotIn(row['ticker'], approved)
                self.assertGreaterEqual(int(row['matched']), max(2,0.8*int(row['checked'])))
                self.assertEqual(len(row['sha256']),64)
                approved.add(row['ticker'])
        self.assertTrue({'ATVI','JAMF','EA','BERY'}.issubset(approved))
