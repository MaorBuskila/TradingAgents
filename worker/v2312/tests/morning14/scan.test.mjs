import test from 'node:test'
import assert from 'node:assert/strict'
import { scan } from '../../lib/morning14/scan.mjs'
import { SYMBOLS } from '../../lib/alpaca/adapter.mjs'

const days = []
for (let t=Date.UTC(2024,0,2); days.length<500; t+=86400000) {
  const d = new Date(t)
  if (![0,6].includes(d.getUTCDay())) days.push(d.toISOString().slice(0,10))
}
const pair = {day:days.at(-1), previous:days.at(-2)}
function series(close=100, volume=100, base=90) {
  return days.map((day,i) => {
    const price = i===499 ? close : i===498 ? 100 : base
    return {day,open:price,high:price+1,low:price-1,close:price,volume:i===499 ? volume : 100}
  })
}

test('complete and quiet is distinct from missing, stale, malformed or mixed sessions', () => {
  const full = Object.fromEntries(SYMBOLS.map(s=>[s,series()]))
  const quiet = scan(full,pair)
  assert.equal(quiet.covered,50)
  assert.equal(quiet.selected,null)
  assert.deepEqual(quiet.top,[])
  assert.deepEqual(quiet.missing,[])
  delete full.AAPL
  full.NVDA.at(-1).high=10
  full.MSFT.at(-2).day=days.at(-3)
  full.AMZN.at(-1).symbol='NVDA'
  full.GOOGL.shift()
  full.META.at(-1).day='2030-04-01'
  full.EXTRA=series(200)
  const partial = scan(full,pair)
  assert.equal(partial.covered,44)
  assert.deepEqual(partial.missing,SYMBOLS.slice(0,6))
  assert.equal(partial.selected,null)
  assert.equal(scan({},pair).covered,0)
  assert.throws(()=>scan(full,{...pair,day:pair.previous}), /invalid_sessions/)
})

test('thresholds are inclusive and use previous twenty volumes, excluding today', () => {
  const result = scan({NVDA:series(103),AAPL:series(101.5,150),MSFT:series(98.5,149),
    AMD:series(101.49,200),AVGO:series(97.01)}, pair)
  assert.deepEqual(result.top.map(r=>r.symbol),['NVDA','AAPL'])
  assert.equal(result.top[1].volRatio,1.5)
  assert.equal(result.top[1].cross,null)
  assert.equal(result.rows.find(r=>r.symbol==='MSFT').pct,-1.5)
})

test('a fresh SMA50 crossing in either direction qualifies at 1.5%', () => {
  const r=scan({AAPL:series(101.5,90,101),AMD:series(98.5,90,99)},pair)
  assert.deepEqual(r.top.map(x=>x.cross),['up','down'])
})

test('priority only from explicit lists, stable ties, top three and one selected', () => {
  const data={AMD:series(96),AAPL:series(105),MSFT:series(97),NVDA:series(106),AVGO:series(94)}
  const before=structuredClone(data)
  assert.equal(scan(data,pair).selected,'AVGO')
  const r=scan(data,{...pair,holdings:['MSFT','AAPL'],thesis:['AMD']})
  assert.deepEqual(r.top.map(x=>x.symbol),['MSFT','AMD','AVGO'])
  assert.deepEqual(r.top.map(x=>x.priority),['risk','thesis','watch'])
  assert.equal(r.selected,'MSFT')
  assert.equal(r.gate,'Wait')
  assert.equal(r.trading_approved,false)
  assert.deepEqual(data,before)
})
