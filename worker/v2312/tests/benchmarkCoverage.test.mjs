import test from 'node:test'
import assert from 'node:assert/strict'
import {benchmarkCoverage as coverage,sampleSummary} from '../app/benchmarkCoverage.ts'

test('full coverage keeps a real zero spread',()=>{
  assert.deepEqual(coverage(4,4,0),{state:'full',ratio:'4/4',value:0})
})
test('partial comparison retains signed spread on the matched subset',()=>{
  assert.deepEqual(coverage(8,2,-1.27),{state:'partial',ratio:'2/8',value:-1.27})
})
test('missing or non-finite spreads never become zero',()=>{
  for(const value of [null,undefined,Infinity,NaN,'3']){
    assert.deepEqual(coverage(8,2,value),{state:'missing',ratio:'2/8',value:null})
  }
})
test('no pairs cannot support a spread',()=>{
  for(const total of [0,12])assert.deepEqual(coverage(total,0,3),{state:'missing',ratio:'0/'+total,value:null})
})
test('invalid counts suppress comparisons',()=>{
  for(const args of [[4,5],[4,-1],[null,1],[2,1.5],[2,undefined],[NaN,1]])
    assert.deepEqual(coverage(...args,3),{state:'invalid',ratio:'—',value:null})
})
test('pending observations stay separate from completed samples',()=>{
  assert.match(sampleSummary(0,7),/טרם הושלמו.*בהמתנה 7/)
  assert.match(sampleSummary(4,2),/הושלמו · 4.*בהמתנה 2/)
  assert.match(sampleSummary(4,undefined),/בהמתנה חסר/)
  assert.match(sampleSummary(undefined,0),/שהושלמו חסר/)
})
