import {test} from 'node:test'
import assert from 'node:assert/strict'
import {collect} from '../data/collect.mjs'
import {confirm} from './confirm.mjs'
import {validateInput} from '../integration/gate.mjs'
import {research} from '../host/research.mjs'
async function fixture(){
 const input=await collect({get:async()=>{throw Error()},now:Date.parse('2026-12-25T12:00:00Z')})
 const prices=input.history50.map(x=>[x.day,x.close]),s=input.sources.sec
 return {input,proof:{symbol:'NVDA',prices,confirmation:structuredClone(prices.slice(-2)),revenue:s.usd_millions.revenue,income:s.usd_millions.net_income,filing:s.url,retrievedAt:input.dataQuality.asOf}}
}
test('web corroboration cannot mark raw quotes final',async()=>{
 const {input,proof}=await fixture()
 const i=confirm(input,proof)
 assert.equal(validateInput(i).eligible,false)
 assert.equal(i.dataQuality.priceFinal,false)
 assert.equal(i.dataQuality.requests,9)
 assert.equal(i.sources.sec.origin,'refresh')
 assert.equal(i.sources.secArchive.origin,'archive')
 assert.equal(i.indicators.close_100_sma,undefined)
})
test('foreign, incomplete, stale and contradictory observations stop the run',async()=>{
 const {input,proof}=await fixture()
 for(const patch of [{income:0},{symbol:'OTHER'},{prices:[]},{confirmation:[]},{retrievedAt:'2026-12-20T00:00Z'},{filing:'https://example.org'}])
  assert.throws(()=>confirm(structuredClone(input),{...proof,...patch}))
 proof.confirmation[0][1]++
 assert.throws(()=>confirm(input,proof))
})
test('resuming a complete run performs no new searches or writes',async()=>{
 const run='nvda-test',question='Any evidence?'
 const call=async a=>{
   assert.equal(a.action,'read')
   return {content:[{text:JSON.stringify({run,symbol:'NVDA',question,attempts:2,revision:2,input:{symbol:'NVDA'},input_id:'unchanged',status:'completed',budget:{provider_credits:0,ai_credits:0,max_attempts:18}})}]}
 }
 const r=await research({run,question,call,open:async()=>assert.fail()})
 assert.equal(r.reason,'completed')
})
