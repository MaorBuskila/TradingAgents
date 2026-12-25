import test from 'node:test'
import assert from 'node:assert/strict'
import {inspectPrices,settlePrices,checkSofi} from './data.mjs'
import alpaca from '../../cloud243/data243.json' with {type:'json'}

// INT-029 historical Yahoo split-adjusted sample across the June 2024 NVDA split.
// Calendar, fee and final flags are controlled inputs for this regression.
function example(){
  const calendar=['2024-06-06','2024-06-07','2024-06-10']
  const series=(symbol,values)=>({symbol,source:'Yahoo Finance',currency:'USD',basis:'split',
    bars:values.map((close,i)=>({date:calendar[i],close,final:true}))})
  return {calendar,symbol:'NVDA',stock:series('NVDA',[121,120.89,121.79]),
    benchmark:series('SPY',[534.66,534.01,535.66]),feeBps:5,sessions:1,
    decidedAt:'2024-06-06T20:00:00Z',today:'2024-06-10'}
}
test('stored Alpaca SIP NVDA OHLCV is historical evidence only',()=>{
  assert.deepEqual(alpaca.bars[0],{symbol:'NVDA',day:'2026-12-23',open:133.905,high:141.33,
    low:133.6065,close:140.81,volume:199228224})
  assert.deepEqual(inspectPrices(alpaca,'NVDA','2026-12-24'),
    {eligible:false,reasons:['unverified_basis','unconfirmed_close']})
})
test('10:1 split on aligned prices and symmetric fees',()=>{
  const r=settlePrices(example())
  assert.equal(r.state,'settled')
  assert.equal(r.entry.date,'2024-06-07')
  assert.equal(r.exit.date,'2024-06-10')
  const cost=.9995/1.0005
  assert.ok(Math.abs(r.net-(121.79/120.89*cost-1))<1e-12)
  assert.ok(Math.abs(r.netAlpha-(121.79/120.89-535.66/534.01)*cost)<1e-12)
})
test('reject invalid alignment, identity, finality, basis and fees before publishing returns',()=>{
  for(const mutate of [
    x=>x.stock.symbol='MSFT',x=>x.benchmark.symbol='QQQ',x=>x.stock.bars[0].symbol='AAPL',
    x=>x.stock.source='other',x=>x.stock.basis='raw',x=>x.stock.basis='dividendsAndSplits',
    x=>x.stock.bars[2].final=false,x=>delete x.benchmark.bars[1].final,x=>x.stock.bars[0].final='true',
    x=>x.today='2024-06-09',x=>x.calendar.pop(),x=>x.benchmark.bars.shift(),x=>x.stock.bars.reverse(),
    x=>x.stock.bars[1].close=Infinity,x=>x.stock.bars[1].close=Number.MIN_VALUE,
    x=>x.feeBps=-1,x=>x.feeBps=10000,x=>delete x.sessions,x=>x.decidedAt='2024-02-30T01:02:03Z'
  ]) {
    const x=example()
    mutate(x)
    const r=settlePrices(x)
    assert.equal(r.state,'blocked',mutate.toString())
    assert.ok(!('net' in r))
  }
})
test('missing stock sessions keep their place in the benchmark calendar',()=>{
  const x=example()
  x.stock.bars.splice(1,1)
  assert.equal(settlePrices(x).state,'gap')
})
test('absence, identity errors and self-attested SOFI responses keep banking disabled',()=>{
  assert.equal(checkSofi().reason,'missing_capture')
  assert.equal(checkSofi({instrument:{key:'security:NVDA'}}).reason,'symbol_mismatch')
  const candidate=checkSofi({instrument:{key:'security:SOFI'},verified:true})
  assert.equal(candidate.eligible,false)
  assert.equal(candidate.reason,'unverified_provider')
})
