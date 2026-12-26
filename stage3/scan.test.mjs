import test from 'node:test'
import assert from 'node:assert/strict'
import {scan} from './scan.mjs'
const row=symbol=>({symbol,priceId:symbol+'-test',bars:Array.from({length:200},(_,i)=>({
  day:new Date(Date.UTC(2025,0,i+1)).toISOString().slice(0,10),
  open:100,high:101,low:99,close:100,volume:200
}))})
test('neutral flat series and deterministic ties',()=>{
  const [a,b]=scan([row('B'),row('A')])
  assert.equal(a.symbol,'A')
  assert.equal(b.score,0)
  assert.equal(a.metrics.rsi,50)
  assert.equal(a.metrics.macd,0)
})
test('prior range and volume exclude current bar',()=>{
  const r=row('ABC')
  Object.assign(r.bars.at(-1),{high:110,close:110,volume:400})
  const [a]=scan([row('AAA'),r])
  assert.equal(a.score,9)
  assert.equal(a.metrics.volumeRatio,2)
  assert.equal(a.metrics.ma200,100.05)
  assert.equal(a.metrics.rsi,100)
  assert(Math.abs(a.metrics.macd-(20/13-20/27))<1e-10)
})
test('event scope and deduplication',()=>{
  const r=row('A')
  const e={symbol:'A',day:r.bars.at(-1).day,url:'https://example.org',kind:'filing'}
  r.events=[e,e,{...e,kind:'news',day:'2099-12-30'},{...e,kind:'news',symbol:'B'}]
  assert.equal(scan([r])[0].score,4)
})
test('reject malformed or mixed snapshots',()=>{
  const a=row('A'), b=row('B')
  assert.throws(()=>scan([a,a]),/duplicate/)
  b.bars.at(-1).day='2026-01-01'
  assert.throws(()=>scan([a,b]),/mixed/)
  b.bars.at(-1).day='2025-02-30'
  assert.throws(()=>scan([b]),/dates/)
  a.bars[1].low=102
  assert.throws(()=>scan([a]),/OHLCV/)
})
