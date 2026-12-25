import unittest
from replay62 import *
from paper import replay
from mark import item

class Extended(unittest.TestCase):
    def test_history(self):
        g,q=data()
        self.assertEqual((len(q),q[0],q[-1]),(54,'2013-06-30','2026-09-30'))
        self.assertEqual(sum(map(len,g.values())),5124)
        self.assertTrue(all(cut(x)<y for x,y in zip(q,q[1:])))

    def test_cutoff(self):
        a=[('2013-08-12','a','base','ok',{'x':[11,77]})]
        self.assertEqual(book(a,'2013-08-19'),book(a+[('2013-08-20','b','RESTATEMENT','ok',{})],'2013-08-19'))

    def test_selection(self):
        h=[{'x':1.3,'y':1.2}]*8
        self.assertEqual(choose(h,['x','y']),['x','y'])
        self.assertEqual(choose(h[:3],['x']),[])
        self.assertEqual(choose([{'y':9}]+h,['x','y']),['x','y'])

    def test_caps(self):
        w=weights(['MSFT','NVDA','AAPL','MU','JPM','JPM'],True)
        self.assertLessEqual(max(w.values()),.1)
        self.assertLessEqual(sum(a for k,a in w.items() if SECT[k]=='XLK'),.25)
        with (BASE/'allocation.tsv').open() as fp:
            for row in csv.DictReader(fp,delimiter='\t'):
                x=json.loads(row['weights'])
                self.assertTrue(all(0<a<=.1 for a in x.values()))
                for s in set(SECT.values()):
                    self.assertLessEqual(sum(a for k,a in x.items() if SECT[k]==s),.250000001)

    def test_lock(self):
        y,j=protect(np.array([1.,.79,.68,2.]))
        self.assertEqual(j,2)
        self.assertEqual(y[-1],.68*.999)

    def test_empty_ledger(self):
        target=json.loads((BASE/'targets.json').read_text())
        state=replay([dict(op='init',input=target)])['state']
        self.assertEqual(state['pending']['execute'],'2026-12-28')
        self.assertFalse(state['fills'])
        self.assertRaises(KeyError,item,state,'2026-12-28',{})

    def test_actions(self):
        state={'shares':{'MSFT':1},'pending':None}
        t=1798120800
        quotes={'MSFT':{'timestamp':[t],'indicators':{'quote':[{'close':[28]}]},
                'events':{'dividends':{'d':{'date':t,'amount':2}}}}}
        from mark import day
        self.assertEqual(item(state,day(t),quotes)['dividends']['MSFT'],2)
