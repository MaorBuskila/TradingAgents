import test from 'node:test'
import assert from 'node:assert/strict'
import {backtest} from '../../lib/v20/backtest.mjs'
import {scan} from '../../lib/morning14/scan.mjs'

const rows=n=>{
  const bars=[]
  for(let d=new Date('2024-01-01');bars.length<n;d.setUTCDate(d.getUTCDate()+1)){
    if([0,6].includes(d.getUTCDay()))continue
    bars.push({day:d.toISOString().slice(0,10),open:100,high:110,low:90,close:100,volume:100})
  }
  return bars
}
test('same leader and crossing as live screen, ties ordered by ticker',()=>{
  const NVDA=rows(500)
  NVDA[499].close=103
  const AAPL=structuredClone(NVDA)
  const b=backtest({NVDA,AAPL})
  const live=scan({NVDA,AAPL},{day:AAPL[499].day,previous:AAPL[498].day})
  assert.equal(b.picks[0].symbol,live.selected)
  assert.equal(b.picks[0].cross,live.top[0].cross)
  assert.equal(b.picks[0].outcomes[5].status,'pending')
  assert.equal(b.quiet,449)
})
test('next open execution, prior volume, same-day decision frozen and non-overlapping trades',()=>{
  const AAPL=rows(56)
  Object.assign(AAPL[50],{close:102,volume:150})
  AAPL[51].open=105
  AAPL[52].close=104
  const b=backtest({AAPL},{feeBps:0})
  const first=b.picks[0]
  assert.equal(first.trigger,'both')
  assert.equal(first.volRatio,1.5)
  assert.ok(Math.abs(first.outcomes[5].netPct-(100/105-1)*100)<1e-5)
  assert.equal(b.portfolio[5].trades,1)
  assert.ok(Math.abs(b.portfolio[5].totalPct-first.outcomes[5].netPct)<1e-5)
  assert.ok(b.signals>1)
  assert.equal(first.outcomes[20].status,'pending')
  const before=backtest({AAPL:AAPL.slice(0,51)}).picks[0]
  assert.deepEqual({...first,outcomes:null},{...before,outcomes:null})
})
test('gaps, splits and duplicate days do not become signals or silently alter exits',()=>{
  const AAPL=rows(120),NVDA=rows(120)
  NVDA[50].close=104
  NVDA.splice(53,1)
  const b=backtest({AAPL,NVDA})
  assert.equal(b.skipped,51)
  assert.equal(b.picks[0].outcomes[5].status,'invalid')
  assert.equal(b.portfolio[5].totalPct,null)
  for(const r of AAPL.slice(60))Object.assign(r,{open:50,close:50,high:51,low:49})
  assert.equal(backtest({AAPL}).skipped,50)
  assert.throws(()=>backtest({AAPL:[...AAPL,AAPL.at(-1)]}),/invalid_series/)
})
