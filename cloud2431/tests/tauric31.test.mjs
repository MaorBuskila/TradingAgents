import {test} from 'node:test'
import assert from 'node:assert/strict'
import {inspectTauric} from '../lib/tauric31/probe.mjs'
const env={TAURIC_KEY:'secret-fixture'}
const fixture=(budget=3,key='security:NVDA')=>async(url,options)=>{
 if(!url.startsWith('https://api.tauric.ai/v1/')||options.redirect!=='error'||options.headers.Authorization!=='Bearer secret-fixture')throw Error('transport')
 const instrument={key,currency:'USD'}
 return Response.json(url.includes('whoami')?{entitlements:['data','mcp'],tier:'standard',credential_id:'secret-fixture'}:
 url.includes('usage')?{account:{pools:[{id:'data',allowance:budget,held:0,used:0}]}}:
 url.includes('history')?{instrument,data:['23','24'].map(d=>({date:'2026-12-'+d,close:125,volume:100}))}:{instrument,price:125})
}
test('typed NVDA responses only',async()=>{
 const report=await inspectTauric(env,fixture())
 assert.equal(report.error,undefined)
 assert.equal(report.history.bars.length,2)
 assert.equal(JSON.stringify(report).includes(env.TAURIC_KEY),false)
})
test('zero or insufficient credits prevent data requests',async()=>{
 const r=await inspectTauric(env,fixture(1))
 assert.deepEqual(Object.keys(r.http),['identity','before'])
})
test('reject different instrument',async()=>assert.equal((await inspectTauric(env,fixture(3,'security:AAPL'))).error,'partial_or_invalid'))
test('credentials never enter errors',async()=>{
 for(const transport of [async()=>{throw Error(env.TAURIC_KEY)},async()=>new Response(env.TAURIC_KEY,{status:401})]){
 const r=await inspectTauric(env,transport)
 assert.equal(r.error,'identity_unavailable')
 assert.ok(!JSON.stringify(r).includes(env.TAURIC_KEY))
 }
 assert.equal((await inspectTauric({},fixture())).error,'missing_credentials')
})
