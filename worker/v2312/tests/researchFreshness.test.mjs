import test from 'node:test'
import assert from 'node:assert/strict'
import {freshness,channelSummary,validCoverage} from '../app/researchFreshness.ts'

const start='2026-12-23T10:00:00.000Z'
const after=hours=>Date.parse(start)+hours*3600000
test('news and social expire strictly after six hours',()=>{
  for(const source of ['news','social']){
    assert.equal(freshness(start,after(6),source).state,'within')
    assert.equal(freshness(start,after(6)+1,source).state,'expired')
  }
})
test('filing windows are measured from asOf even for reviewed documents',()=>{
  assert.equal(freshness(start,after(24),'filings').state,'within')
  assert.equal(freshness(start,after(25),'filings').state,'expired')
  const review='2026-12-24T10:00:00Z'
  assert.equal(freshness(start,after(168),'filings',review).state,'within')
  assert.equal(freshness(start,after(168)+1,'filings',review).state,'expired')
})
test('missing, ambiguous, future and impossible timestamps stay unknown',()=>{
  for(const value of [null,undefined,0,'bad','2026-02-31T10:00:00Z','2026-12-23T10:00:00','2026-12-24T10:00:00Z']){
    assert.equal(freshness(value,after(0),'news').state,'unknown')
  }
  assert.equal(freshness('2026-12-23T12:00:00+02:00',after(0),'news').state,'within')
})
test('zero results still represent a successful feed, missing feeds are unreported',()=>{
  assert.deepEqual(channelSummary([{status:'ok',count:0},{status:'http_429'},{status:'partial'}]),{ok:1,total:3})
  for(const missing of [[],undefined,null])assert.equal(channelSummary(missing),null)
})
test('coverage rejects inconsistent totals and preserves real zeroes',()=>{
  const sample={total:50,checked:1,ready:{news:1,filings:0,social:0}}
  assert.ok(validCoverage(sample))
  for(const patch of [{total:0},{checked:0},{checked:1.5},{ready:{news:-1,filings:0,social:0}}]){
    assert.equal(validCoverage({...sample,...patch}),false)
  }
})
test('an invalid or future review cannot extend the window',()=>{
  for(const review of ['invalid','2026-12-26T10:00:00Z'])
    assert.equal(freshness(start,after(48),'filings',review).state,'unknown')
})
