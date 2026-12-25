import unittest
from datetime import date
from snapshot import Filing, snapshot, compare

Q2, Q3 = date(2026, 6, 30), date(2026, 9, 30)
A, B, C = date(2026, 8, 14), date(2026, 11, 16), date(2026, 12, 1)
MSFT, NVDA = '594918104', '67066G104'
# SEC information tables, two-security excerpt only. See README for links.
COATUE = [
    Filing('1135730', Q2, A, '0000919574-26-005478', 'INITIAL',
           (("594918104",2480017),("594918104",320186),("594918104",136206),("67066G104",1915943),("67066G104",85716),("67066G104",4053538))),
    Filing('1135730', Q3, B, '0000919574-26-007862', 'INITIAL',
           (("594918104",1065564),("594918104",2533536),("594918104",153975),("594918104",25149),("594918104",2077497),("594918104",42290),("594918104",518290),("594918104",41818),("67066G104",2232),("67066G104",1915943),("67066G104",280387),("67066G104",4053538))),
]


def report(day=C, kind='NEW HOLDINGS', qty=10, complete=True):
    return Filing('1135730', Q3, day, 'amend', kind, ((MSFT, qty),), complete)


class Tests(unittest.TestCase):
    def test_coatue_fixed_scope_assume_no_split(self):
        p, ids, errors = snapshot(COATUE, B)
        self.assertFalse(errors)
        self.assertEqual(p['1135730', Q2], {MSFT: 2936409, NVDA: 6055197})
        self.assertEqual(p['1135730', Q3], {MSFT: 6458119, NVDA: 6252100})
        self.assertEqual(compare(p, Q2, Q3, {MSFT: 1, NVDA: 1})[1],
                         {('1135730', MSFT): 3521710, ('1135730', NVDA): 196903})

    def test_unpublished(self):
        p = snapshot(COATUE, date(2026, 11, 13))[0]
        self.assertEqual(compare(p, Q2, Q3, {MSFT: 1}), (set(), {}))

    def test_late(self):
        self.assertEqual(snapshot(COATUE+[report()], B), snapshot(COATUE, B))

    def test_additive(self):
        self.assertEqual(snapshot(COATUE+[report()], C)[0]['1135730', Q3][MSFT], 6458129)

    def test_replace(self):
        self.assertEqual(snapshot(COATUE+[report(kind='RESTATEMENT')], C)[0]['1135730', Q3], {MSFT: 10})

    def test_duplicate(self):
        self.assertEqual(snapshot(COATUE*2, B), snapshot(COATUE, B))

    def test_conflict(self):
        with self.assertRaises(ValueError):
            snapshot([report(), report(qty=11)], C)

    def test_orphan(self):
        self.assertTrue(snapshot([report()], C)[2])

    def test_bad_input(self):
        for f in (report(B), report(complete=False), report(qty=-1), report(kind='13F-NT')):
            p, _, errors = snapshot(COATUE+[f], C)
            self.assertTrue(errors)
            self.assertFalse(compare(p, Q2, Q3, {MSFT: 1})[0])

    def test_split_and_missing_factor(self):
        p = {('x', Q2): {'a': 3, 'b': 4}, ('x', Q3): {'a': 6, 'b': 2}}
        self.assertEqual(compare(p, Q2, Q3, {'a': 2})[1], {('x','a'): 0})

    def test_not_adjacent(self):
        with self.assertRaises(ValueError):
            compare({}, Q2, C, {})

    def test_first_time_filer(self):
        p = {('new', Q3): {'a': 500}}
        self.assertEqual(compare(p, Q2, Q3, {'a': 1}), (set(), {}))

    def test_constant_shares(self):
        p = {('x', Q2): {'a': 10}, ('x', Q3): {'a': 10}}
        self.assertEqual(compare(p, Q2, Q3, {'a': 1})[1], {('x','a'): 0})
