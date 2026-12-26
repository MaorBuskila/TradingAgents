import {test} from 'node:test'
import assert from 'node:assert/strict'
import {start,read} from './session.mjs'
import {metrics} from './metrics.mjs'

const run='metrics-test'
async function setup(close,includeSEC=true){
 const db=new Map()
 db.put=async(key,value,{onlyIf}={})=>{
   const current=db.get(key)
   if(onlyIf&&(onlyIf.etagMatches?current?.etag!==onlyIf.etagMatches:current))return null
   const file={etag:crypto.randomUUID(),json:async()=>JSON.parse(value)}
   db.set(key,file)
   return file
 }
 const bars=[{day:'2025-01-02',close:100},{day:'2025-01-03',close}]
 const sources={prices:{date:bars[1].day,origin:'archive'}}
 if(includeSEC)sources.sec={period:'2024-09-30',date:'2024-11-12',origin:'archive',usd_millions:{revenue:400,net_income:60}}
 await start(db,{run,mode:'metrics',symbol:'NVDA',question:'NVDA metrics'},async()=>({
   symbol:'NVDA',currency:'USD',basis:'raw',source:'fixture',bars,history50:bars,sources,
   dataQuality:{mode:'historical',requests:0,priceFinal:false,asOf:'2025-01-04T00:00:00Z'}
 }))
 return db
}
test('concurrent deterministic metrics requests yield one terminal report with computed references',async()=>{
 const db=await setup(110)
 await Promise.all([metrics(db,run),metrics(db,run)])
 const s=await read(db,run)
 assert.equal(s.status,'completed')
 assert.equal(s.attempts,3)
 assert.equal(s.envelope.trading_approved,false)
 assert.deepEqual(s.envelope.decision.evidence_ids,['e1','e2'])
 assert.match(s.envelope.decision.summary,/10\.00% \[e1\]/)
 assert.match(s.envelope.decision.summary,/15\.00% \[e2\]/)
 assert.deepEqual(await metrics(db,run),s)
 await assert.rejects(metrics(db,'normal-run'),/dedicated/)
})
test('lost reply resumes from committed price evidence with no SEC data',async()=>{
 const db=await setup(90,false)
 const put=db.put
 db.put=async(...args)=>{
   const saved=await put(...args)
   if(saved&&(await saved.json()).revision===1){
     db.put=put
     throw Error('lost reply')
   }
   return saved
 }
 await assert.rejects(metrics(db,run),/lost reply/)
 const s=await metrics(db,run)
 assert.equal(s.attempts,2)
 assert.match(s.envelope.decision.summary,/-10\.00% \[e1\]/)
 assert.match(s.envelope.decision.summary,/SEC margin unavailable/)
})
