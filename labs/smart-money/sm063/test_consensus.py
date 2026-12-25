import unittest
from consensus import ROOT, rows, signal, build, votes, book, Counter, defaultdict, eligible


class TestConsensus(unittest.TestCase):
    def test_troy_and_small_or_negative_changes(self):
        self.assertIsNone(signal(1632408,1632979,586778344,600000000))
        self.assertIsNone(signal(100,109,100,100))
        self.assertIsNone(signal(100,99,100,100))
        self.assertIsNone(signal(0,1,24,10000))

    def test_boundaries(self):
        self.assertEqual(signal(0,1,25,10000), .0025)
        self.assertEqual(signal(100,110,275,10000), .0025)

    def test_cutoff(self):
        old = ('2026-10-01','a','base','ok',{'a':[10,10]})
        late = ('2026-11-20','b','RESTATEMENT','ok',{'a':[30,30]})
        self.assertEqual(book([old,late],'2026-11-19')['a'][0],10)

    def test_single_manager_and_missing_previous(self):
        g = defaultdict(list)
        g['0001633313','2026-06-30']=[('2026-08-01','a','base','ok',{'x':[1,2]})]
        for m in ['0001633313','0001542927']:
            g[m,'2026-09-30']=[('2026-10-01','b','base','ok',{'y':[2,2]})]
        self.assertEqual(votes(g,'2026-06-30','2026-09-30'),(1,{}))

    def test_caps_and_duplicates(self):
        pool = [(str(i).zfill(6)+'100', str(i), [(1,1,1,1,.01)]*2) for i in range(30)]
        pool.append(('000000200','other',[(1,1,1,1,.01)]*3))
        selected = build(pool,{t:str(i//5) for i,(_,t,_) in enumerate(pool)})
        self.assertIn('other',selected)
        self.assertNotIn('0',selected)
        self.assertEqual(len(selected),20)
        self.assertEqual(len(build(pool,{t:'same' for _,t,_ in pool})),4)

    def test_split(self):
        market = ({'V':[1]}, {}, {'V':[('2026-09-01',2)]})
        self.assertEqual(eligible('V','id',[],'2026-06-30','2026-09-30',0,market),'split')

    def test_all_portfolios(self):
        by_q = defaultdict(list)
        for r in rows(ROOT/'holdings.tsv'):
            by_q[r['quarter']].append(r)
            self.assertGreaterEqual(int(r['managers']),2)
            self.assertEqual(float(r['weight']),.035)
        self.assertEqual(len(by_q),45)
        for q, group in by_q.items():
            self.assertLessEqual(max(Counter(r['sector'] for r in group).values()),4)
            self.assertLessEqual(len(group),20)
            self.assertEqual(len(group),len(set(r['ticker'] for r in group)))
        counts = Counter(r['ticker'] for r in rows(ROOT/'latest.tsv'))
        self.assertEqual(counts,{r['ticker']:int(r['managers']) for r in by_q[max(by_q)]})
