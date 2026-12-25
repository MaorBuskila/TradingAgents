// Run after building upstream. No credentials, network or production wiring.
import test from 'node:test'
import assert from 'node:assert/strict'
import {settle} from '../../upstream/dist/engine/settlement.js'
import raw from '../../cloud243/data243.json' with {type:'json'}

// Yahoo Finance historical Close (split adjusted) and Adj Close (also dividends).
// Snapshot 2026-12-25, rounded USD as displayed, not point-in-time total return data.
// https://finance.yahoo.com/quote/NVDA/history/?period1=1613687279&period2=1771453658
// https://finance.yahoo.com/quote/SPY/history/?filter=history&frequency=1d&interval=1d&period1=0&period2=1900000000
// https://investor.nvidia.com/investor-resources/faqs/ (10:1 split after June 7).
// Final flags and fee rates are simulation inputs. Yahoo rows have no final flag.
const dates = ['2024-06-06','2024-06-07','2024-06-10']
const closes = {
  split: [[121.00,120.89,121.79],[534.66,534.01,535.66]],
  dividendsAndSplits: [[120.46,120.35,121.25],[517.64,517.01,518.61]]
}
const series = basis => closes[basis].map(values=>({
  source:'Yahoo Finance',basis,currency:'USD',
  bars:values.map((close,i)=>({date:dates[i],close,final:true}))
}))

// The adapter owns price-basis checks and fees. The pinned engine owns timing,
// gap handling, finality and gross return. Fixed calendar for this fixture only.
function compare([stock,benchmark], feeBps, decidedAt='2024-06-06T20:00:00Z') {
  assert.ok(Object.hasOwn(closes,stock.basis),'unsupported basis')
  for (const s of [stock,benchmark]) {
    assert.equal(s.basis,stock.basis,'mixed basis')
    assert.equal(s.currency,'USD')
    assert.equal(s.source,'Yahoo Finance')
    const seen = new Set()
    for (const b of s.bars) {
      assert.ok(dates.includes(b.date) && !seen.has(b.date),'unexpected date')
      seen.add(b.date)
      assert.ok(b.close===null || (Number.isFinite(b.close) && b.close>0),'bad close')
      assert.equal(typeof b.final,'boolean','missing finality')
    }
  }
  assert.deepEqual(benchmark.bars.map(b=>b.date),dates,'incomplete calendar')
  assert.ok(Number.isFinite(feeBps) && feeBps>=0 && feeBps<10000,'bad fee')
  const outcome = settle(dates[0],stock.bars,benchmark.bars,dates[2],{sessions:1, decidedAt})
  if (outcome.state!=='settled') return outcome
  // Buy with cash including fee, sell net of fee. Same bps per side for both.
  const rate = feeBps/10000
  const net = r=>(1+r)*(1-rate)/(1+rate)-1
  return {...outcome, net:net(outcome.raw), netAlpha:net(outcome.raw)-net(outcome.benchmarkReturn)}
}
const near = (a,b)=>assert.ok(Math.abs(a-b)<1e-12)
test('10:1 split weekend, close boundary and identical two-sided cost model',()=>{
  const pair=series('split')
  const gross=compare(pair,0)
  assert.equal(gross.state,'settled')
  assert.equal(gross.entry.date,dates[1])
  assert.equal(gross.exit.date,dates[2])
  near(gross.raw,121.79/120.89-1)
  near(gross.benchmarkReturn,535.66/534.01-1)
  near(gross.netAlpha,gross.alpha)
  const charged=compare(pair,5)
  near(charged.net,121.79*0.9995/(120.89*1.0005)-1)
  near(charged.netAlpha,charged.net-(535.66*0.9995/(534.01*1.0005)-1))
  assert.equal(compare(pair,0,'2024-06-06T19:59:59Z').exit.date,dates[1])
})
test('both dividend-adjusted series use the same dates and basis',()=>{
  const out=compare(series('dividendsAndSplits'),0)
  near(out.alpha,121.25/120.35-518.61/517.01)
})
test('raw Alpaca extract, mixed adjustment and incompatible sources blocked',()=>{
  assert.throws(()=>compare([raw,series('split')[1]],0),/unsupported basis/)
  assert.throws(()=>compare([series('split')[0],series('dividendsAndSplits')[1]],0),/mixed basis/)
  const pair=series('split')
  pair[1].source='other'
  assert.throws(()=>compare(pair,0))
})
test('absent stock session or null price remains a gap, missing benchmark date blocked',()=>{
  const pair=series('split')
  pair[0].bars.splice(1,1)
  assert.equal(compare(pair,0).state,'gap')
  pair[1].bars.splice(1,1)
  assert.throws(()=>compare(pair,0),/incomplete calendar/)
  const noClose=series('split')
  noClose[1].bars[1].close=null
  assert.equal(compare(noClose,0).state,'gap')
})
test('unconfirmed prices yield no return and missing finality is invalid',()=>{
  for (const side of [0,1]) {
    const pair=series('split')
    pair[side].bars[2].final=false
    const out=compare(pair,0)
    assert.equal(out.state,'immature')
    assert.ok(!('net' in out))
    delete pair[side].bars[2].final
    assert.throws(()=>compare(pair,0),/missing finality/)
  }
})
test('invalid fees, duplicate timestamps and nonfinite closes fail closed',()=>{
  for (const fee of [NaN,-1,10000,undefined]) assert.throws(()=>compare(series('split'),fee),/bad fee/)
  const pair=series('split')
  pair[0].bars[1].close=Infinity
  assert.throws(()=>compare(pair,0),/bad close/)
  pair[0].bars[1]=pair[0].bars[0]
  assert.throws(()=>compare(pair,0),/unexpected date/)
})
