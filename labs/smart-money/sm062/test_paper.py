import json
from pathlib import Path
import tempfile
import unittest
from paper import START, next_session, update


def weights(n=1,day=START):
    return dict(asof=day,weights={f'S{i}':.10 for i in range(n)},
                sectors={f'S{i}':['XLK','XLY','XLC','XLE','XLV','XLU'][i//2] for i in range(n)})


def daily(day,price=100,n=1):
    return dict(asof=day,prices={f'S{i}':price for i in range(n)})


class TestPaper(unittest.TestCase):
    def setUp(self):
        home=tempfile.TemporaryDirectory()
        self.addCleanup(home.cleanup)
        self.path=Path(home.name)/'ledger.json'

    def do(self,op,item=None):
        return update(self.path,op,item)['state']

    def test_start_and_fee(self):
        first=self.do('init',weights(10))
        self.assertEqual(first['pending']['execute'],'2026-12-28')
        self.assertEqual(first['fills'],[])
        self.assertEqual(first['cash'],100000.)
        s=self.do('close',daily('2026-12-28',100,10))
        self.assertAlmostEqual(s['nav'],100000/1.001)
        self.assertGreaterEqual(s['cash'],0)
        self.assertAlmostEqual(s['nav']+sum(f['fee'] for f in s['fills']),100000.)
        self.assertEqual(self.do('status'),s)

    def test_bad_order(self):
        bad=[]
        for val in (-1,.15,float('nan'),True):
            w=weights()
            w['weights']['S0']=val
            bad.append(w)
        w=weights(3)
        w['sectors']['S2']='XLK'
        bad.extend([w,weights(11),weights(1,'2026-12-28')])
        for invalid in bad:
            with self.assertRaises(ValueError):
                self.do('init',invalid)
            self.assertFalse(self.path.exists())

    def test_missing_or_replayed_session(self):
        self.do('init',weights())
        before=self.path.read_bytes()
        for day in [START,'2026-12-25','2026-12-29']:
            with self.assertRaises(ValueError):
                self.do('close',daily(day))
        with self.assertRaises(ValueError):
            self.do('close',daily('2026-12-28',n=0))
        self.assertEqual(before,self.path.read_bytes())
        self.do('close',daily('2026-12-28'))
        with self.assertRaises(ValueError):
            self.do('close',daily('2026-12-28'))

    def test_stop_and_gap(self):
        self.do('init',weights(10))
        self.do('close',daily('2026-12-28',100,10))
        s=self.do('close',daily('2026-12-29',79,10))
        self.assertTrue(s['locked'])
        self.assertTrue(s['shares'])
        s=self.do('close',daily('2026-12-30',60,10))
        self.assertFalse(s['shares'])
        self.assertAlmostEqual(s['nav'],100000/1.001*.60*.999)
        self.assertGreater(s['max_drawdown'],.30)
        with self.assertRaises(ValueError):
            self.do('target',weights(1,'2026-12-30'))

    def test_split_dividend_rebalance(self):
        self.do('init',weights())
        s=self.do('close',daily('2026-12-28'))
        quoted=daily('2026-12-29',50)
        quoted.update(splits={'S0':2},dividends={'S0':.5})
        after=self.do('close',quoted)
        self.assertAlmostEqual(after['nav'],s['nav']+s['shares']['S0'])
        self.do('target',weights(0,'2026-12-29'))
        sold=self.do('close',daily('2026-12-30',50))
        self.assertAlmostEqual(sold['nav'],after['nav']-.001*after['shares']['S0']*50)
        self.assertEqual(sold['shares'],{})

    def test_revision_integrity(self):
        self.do('init',weights())
        with self.assertRaises(ValueError):
            self.do('init',weights())
        doc=json.loads(self.path.read_text())
        doc['state']['cash']=7
        self.path.write_text(json.dumps(doc))
        with self.assertRaises(ValueError):
            self.do('status')

    def test_calendar(self):
        self.assertEqual(next_session('2026-12-31'),'2027-01-04')
        self.assertEqual(next_session('2027-03-25'),'2027-03-29')
        with self.assertRaises(ValueError):
            next_session('2028-12-29')
