import test from 'node:test'
import assert from 'node:assert/strict'
import { evaluate, summarize, risk } from '../../lib/v20/metrics.mjs'
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-9,a+' vs '+b)
const days=['2026-12-24','2026-12-28','2026-12-29','2026-12-30','2026-12-31','2027-01-04','2027-01-05']
const bars=days.map((day,i)=>({day,open:100,high:120,low:90,close:i===0?90:100+2*i}))
test('next open to fifth close charges both sides, excursions are before fees',()=>{
  const spy=bars.map(b=>({...b,close:100}))
  const r=evaluate(bars,0,5,{benchmarks:{SPY:spy,QQQ:spy.slice(2)}})
  assert.equal(r.status,'ok')
  assert.equal(r.entryDay,days[1]);assert.equal(r.exitDay,days[5])
  close(r.grossPct,10);close(r.netPct,100*(110*.9995/(100*1.0005)-1))
  close(r.mfePct,20);close(r.maePct,-10)
  close(r.excess.SPY,10*.9995/1.0005)
  assert.equal(r.excess.QQQ,null)
  assert.equal(evaluate(bars,0,20).status,'pending')
})
test('entry respects the completed decision timestamp, including summer time',()=>{
  const first=(completedAt,data=bars)=>evaluate(data,0,1,{completedAt}).entryDay
  assert.equal(first('2026-12-28T04:05:00+02:00'),days[1])
  assert.equal(first('2026-12-28T14:30:00Z'),days[2])
  const summer=bars.slice(0,3).map((b,i)=>({...b,day:'2026-07-0'+(6+i)}))
  assert.equal(first('2026-07-07T13:30:00Z',summer),'2026-07-08')
  assert.equal(first('2026-07-07T13:29:59Z',summer),'2026-07-07')
  assert.equal(first('unknown'),null)
})
test('invalid observations do not become returns',()=>{
  assert.equal(evaluate(bars.filter((_,i)=>i!==2),0,5,{benchmarks:{SPY:bars}}).status,'invalid')
  assert.equal(evaluate([bars[0],bars[1],bars[1]],0,2).status,'invalid')
  assert.equal(evaluate([bars[0],{...bars[1],low:101}],0,1).status,'invalid')
  assert.equal(evaluate(bars,0,1,{feeBps:-1}).status,'invalid')
})
test('summary excludes missing comparisons and incomplete trades',()=>{
  const a=evaluate(bars,0,5,{feeBps:0,benchmarks:{SPY:bars}})
  const s=summarize([a,{...a,netPct:-4,excess:{}},evaluate(bars,0,20),{status:'invalid'}])
  assert.equal(s.count,2);assert.equal(s.pending,1);close(s.meanPct,3);close(s.medianPct,3)
  assert.equal(s.winPct,50);assert.equal(s.qqqPct,null);assert.equal(s.spyCount,1);close(s.spyPct,0)
  assert.equal(summarize([]).winPct,null)
})
test('daily risk uses initial capital, compound peak and annualized sample volatility',()=>{
  const r=risk([-.1,.2,-.2,-.1])
  close(r.maxDrawdownPct,-28)
  close(risk([.1,0]).sharpe,Math.sqrt(126))
  close(risk([-.1]).maxDrawdownPct,-10)
  assert.equal(risk([.1,.1,.1]).sharpe,null)
  assert.equal(risk([]).maxDrawdownPct,null)
})
