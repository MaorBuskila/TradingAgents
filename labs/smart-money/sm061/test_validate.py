import unittest
from validate import *


class ReplayTests(unittest.TestCase):
    def test_panel(self):
        self.assertEqual(len(M),100)
        self.assertEqual(len(records()),1946)
        self.assertEqual(sum(len(a) for a in records().values()),2129)
        self.assertEqual(len(list(signals())),6040)

    def test_late(self):
        group=records()['0001112520','2024-03-31']
        self.assertFalse(book(group,'2024-05-12'))
        self.assertNotEqual(book(group,'2024-05-13'),book(group,'2024-05-23'))
        self.assertEqual(book(group,'2024-05-13'),book(group[:1],'2024-05-13'))

    def test_technical_lag(self):
        p=np.tile([100.,101.,102.,101.,103.],15)
        old=technical(p,50)
        p[50:]=0
        self.assertEqual(technical(p,50),old)
        self.assertFalse(technical(p,49))

    def test_stops(self):
        idx=np.ones(400)
        nav=idx.copy()
        nav[100:]=.65
        nav[101:]=.5
        p,events=risk(nav,idx)
        self.assertEqual(events,[('exit',101)])
        self.assertTrue(np.all(p[101:]==p[101]))
        self.assertLess(p[-1],.70)

    def test_price_cost(self):
        p={IDX:np.ones(20),'AMD':np.linspace(1,2,20)}
        plan=[(5,['AMD'])]
        self.assertAlmostEqual(curve(plan,p,'base')[-1],2/p['AMD'][5]*(1-FEE)**2)
        self.assertEqual(curve(plan,p,'strip')[-1],1)

    def test_cap(self):
        ds=[(date(2021,12,31)+timedelta(days=i)).isoformat() for i in range(1840)]
        vals={t:np.ones(len(ds)) for t in T.values()}
        plans,_=schedule(ds,vals,defaultdict(list))
        for j,p in plans['Net4Cap','pool']:
            self.assertGreaterEqual(len(p),5)
            self.assertEqual(len([s for s in p if s!=IDX]),len(set(p)-{IDX}))

    def test_no_post_selection(self):
        ds=[(date(2021,12,31)+timedelta(days=i)).isoformat() for i in range(1840)]
        p={('Top3',m):[(bisect_right(ds,cutoff(i)),['A']) for i in range(20)] for m in M}
        vs={m:np.linspace(1,1+i/100,len(ds)) for i,m in enumerate(M)}
        args=(ds,np.ones(len(ds)),vs,p,'Top3')
        first=walk(*args)[2][0]
        vs[next(iter(M))][bisect_right(ds,cutoff(8)):]=1e3
        self.assertEqual(first,walk(*args)[2][0])
