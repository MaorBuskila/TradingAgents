import unittest
from breadth import data, classify, ranks, audit, eligible, equity


class SM005(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.m,cls.f,cls.g,cls.x,cls.rows=data()
        cls.clean=classify(cls.rows)

    def test_review(self):
        self.assertEqual(sum(bool(audit(r)) for r in self.f),73)
        self.assertEqual(len(self.g),26)
        self.assertEqual(set(self.x),{'0000909661','0001536411','0001541617','0001709323'})

    def test_amendment(self):
        f=[dict(r) for r in self.f]
        for r in f:
            if r['cik']=='0000909661':
                r['confidential']='N'
        g,_=eligible(f,['0000909661'])
        self.assertEqual(len(g['0000909661'][0]),2)

    def test_future(self):
        late=dict(self.f[0],filed='2027-01-01',period='2026-09-30',cik=next(iter(self.g)))
        self.assertEqual(eligible(self.f+[late],self.m),(self.g,self.x))

    def test_excluded(self):
        self.assertEqual(len(self.clean),890)
        codes={r['code'] for r in self.clean}
        self.assertTrue(codes.isdisjoint({'78392B206','T19377109','22788C105','08862E109'}))
        self.assertFalse(equity(dict(SSHPRNAMTTYPE='SH',PUTCALL='PUT')))
        self.assertFalse(equity(dict(SSHPRNAMTTYPE='PRN')))

    def test_breadth(self):
        a,b,c=ranks(self.clean)
        self.assertEqual([len(a),len(b),len(c)],[20,20,21])
        self.assertEqual((a[0]['code'],a[0]['net'],b[0]['code'],b[0]['net']),('30303M102',7,'02079K305',-8))
        ms=next(r for r in c if r['code']=='594918104')
        self.assertEqual((ms['up'],ms['down'],ms['new']),(5,5,3))
        self.assertEqual(ranks(list(reversed(self.clean))),[a,b,c])

    def test_unique_votes(self):
        for r in self.clean:
            self.assertLessEqual(r['up']+r['down'],len(self.g))
            self.assertLessEqual(r['new'],r['up'])
            self.assertLessEqual(r['exits'],r['down'])
            self.assertTrue(set(r['pairs'])<=self.g.keys())
