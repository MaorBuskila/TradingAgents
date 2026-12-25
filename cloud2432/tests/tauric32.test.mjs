import {test} from 'node:test'
import assert from 'node:assert/strict'
import {audit,bound} from '../lib/tauric32/audit.mjs'
function mock(credits=3000,held=0){
 const db=new Map(),urls=[]
 const env={TAURIC_KEY:'hidden-token',BUCKET:{async get(k){return db.has(k)?{json:async()=>JSON.parse(db.get(k))}:null},async put(k,v,opt){if(opt&&db.has(k))return null;db.set(k,v);return {}}}}
 const day='2026-12-24',bar={date:day,close:140,volume:10}
 const local=async()=>({bars:[{...bar,day}],indicators:{rsi_14:41}})
 const send=async(url,opt)=>{
 urls.push(url)
 const instrument={key:'security:'+url.split('/')[5],currency:'USD'}
 if(opt.redirect!=='error'||opt.method!=='GET')throw Error('transport')
 if(url.includes('usage'))return Response.json({account:{pools:[{id:'ai',used:0},{id:'data',used:0,held,allowance:credits}]}})
 return Response.json({instrument,data:[{...bar,accession:'0000000000-00-000000',id:'art_1',key:'X'}],price:140,rsi:41,through:day,token:env.TAURIC_KEY})
 }
 return {run:()=>audit(env,local,send),urls,env,local}
}
test('fixed cap, data only, identical second call uses cache',async()=>{
 const {run,urls}=mock()
 const r=await run()
 assert.equal(r.status,'finished')
 assert.equal(r.attempts,bound)
 assert.equal(bound,30)
 assert.equal(Object.keys(r.prices).length,5)
 assert.ok(urls.every(x=>x.startsWith('https://api.tauric.ai/v1/')&&!/research|inference|copilot|thesis|digest/.test(x)))
 assert.ok(!JSON.stringify(r).includes('hidden-token'))
 assert.ok((await run()).cached)
 assert.equal(urls.length,30)
})
test('no budget no market requests',async()=>{const {run,urls}=mock(1);assert.equal((await run()).status,'quota');assert.equal(urls.length,1)})
test('concurrent runs share a single reservation',async()=>{const {run,urls}=mock();const results=await Promise.all([run(),run()]);assert.ok(results.some(x=>x.error==='already_reserved'));assert.equal(urls.length,30)})
test('no access or failed meter fails closed',async()=>{const {env,local}=mock();assert.equal((await audit({},local)).error,'configuration');assert.equal((await audit(env,local,async()=>{throw Error('hidden-token')})).status,'quota')})
test('pilot blocks expansion on missing data',async()=>{const {env,local}=mock();const r=await audit(env,local,async()=>Response.json({account:{pools:[{id:'ai',used:0},{id:'data',used:0,held:0,allowance:3000}]}}));assert.equal(r.status,'pilot');assert.equal(r.attempts,5)})
test('missing held leaves an extra run in reserve',async()=>{
 const a=await mock(3000,null).run()
 assert.equal(a.stages[0].before.remaining,2970)
 assert.equal(a.status,'finished')
 assert.equal((await mock(31,null).run()).status,'quota')
 assert.equal((await mock(3000,2999).run()).status,'quota')
 assert.equal((await mock(3000,-1).run()).status,'quota')
})
test('SEC supplement requires successful audit, checks period, scaling and cache',async()=>{
 const {reconcile}=await import('../lib/tauric32/audit.mjs')
 const {env,run}=mock()
 assert.equal((await reconcile(env)).error,'missing_audit')
 await run()
 let calls=0
 const send=async url=>{
  calls++
  return Response.json(url.includes('usage')?{account:{pools:[{id:'ai',used:0},{id:'data',used:0,held:null,allowance:3000}]}}:{instrument:{key:'security:NVDA'},data:['Assets','Revenues','NetIncomeLoss'].map(tag=>({key:'us-gaap:'+tag,values:[{unit:{kind:'currency',currency:'USD',multiplier:1000},value:4,accession:'0000000000-00-000000',period:{end:'2026-10-25',start:tag==='Assets'?null:'2026-07-27'}}]}))})
 }
 const x=await reconcile(env,send)
 assert.equal(x.status,'complete')
 assert.equal(x.facts.Assets,4000)
 assert.equal((await reconcile(env,send)).cached,true)
 assert.equal(calls,3)
})
