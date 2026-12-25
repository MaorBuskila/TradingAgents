import unittest
from replay import *


def rows(name):
    return list(csv.DictReader((ROOT/(name+'.tsv')).read_text().splitlines(),delimiter='\t'))


class Verify(unittest.TestCase):
    def test_pairs(self):
        self.assertEqual(len(Q),20)
        self.assertEqual(sum(bool(a) for m,q,d,a,b in events()),481)
        self.assertEqual(sum(n for q,d,n,cs in consensus()),481)

    def test_no_retroactive_edit(self):
        args=('0001112520','2024-03-31','2024-05-13')
        before=book(*args)
        self.assertTrue(before)
        self.assertNotEqual(before,book(*args[:2],'2024-05-23'))
        self.assertIsNone(book(*args[:2],'2024-05-12'))
        self.assertIsNone(book('0001541617','2022-03-31','2022-05-17'))

    def test_timing(self):
        days=[r['date'] for r in rows('nav')]
        self.assertEqual(len(set(days)),1250)
        for r in rows('events'):
            self.assertEqual(days[bisect_right(days,r['disclosure_or_cutoff'])],r['entry'])
            if r['manager']=='pool':
                self.assertEqual((date.fromisoformat(r['disclosure_or_cutoff'])-date.fromisoformat(r['period'])).days,50)
            if r['period']=='2026-09-30':
                self.assertEqual(r['d90'],'-')

    def test_survivors(self):
        managers=rows('managers')
        self.assertEqual(len(managers),30)
        self.assertEqual(sum(r['grade']=='rank' for r in managers),26)
        self.assertEqual(sum(int(r['slots'])-int(r['used']) for r in managers),68)
        self.assertTrue(any(r['flag']=='split' for r in rows('events')))

    def test_nav(self):
        nav=rows('nav')
        for row in rows('strategies'):
            vals=np.array([float(r[row['name']]) for r in nav])
            self.assertEqual(vals[0],1)
            self.assertTrue(np.all(vals>0))
            self.assertAlmostEqual(100*(vals[-1]-1),float(row['total_pct']),places=3)
            self.assertAlmostEqual(100*min(vals/np.maximum.accumulate(vals)-1),float(row['drawdown_pct']),places=3)

    def test_cap(self):
        for r in rows('intervals'):
            if r['name']=='Net4Cap':
                a=r['targets'].split(',')
                self.assertLessEqual(max([a.count(t)/len(a) for t in a if t!=INDEX] or [0]),.2)
