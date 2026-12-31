import test from 'node:test'
import assert from 'node:assert/strict'
import {next,enqueue,lookup} from './queue.mjs'
import worker from './worker.mjs'
function bucket(){
 const db=new Map()
 db.put=async(k,v,{onlyIf:q}={})=>{
   if(q&&(q.etagMatches?q.etagMatches!==db.get(k)?.etag:db.has(k)))return null
   const f={etag:crypto.randomUUID(),json:async()=>JSON.parse(v)}
   db.set(k,f);return f
 }
 return db
}
const job={run:'job-test',symbol:'NVDA',question:'risk?',mode:'enqueue'}
test('explicit queue only, idempotent and survives closing the page',async()=>{
 const db=bucket()
 assert.equal((await next(db)).status,'empty')
 const r=await worker.fetch(new Request('https://lab/stage1/start',{method:'POST',
 headers:{origin:'https://lab','content-type':'application/json'},body:JSON.stringify(job)}),{BUCKET:db})
 assert.equal((await r.json()).status,'queued')
 assert.deepEqual(await next(db),await enqueue(db,job))
 await assert.rejects(enqueue(db,{...job,question:'other'}))
 await assert.rejects(enqueue(db,{...job,symbol:'MSFT'}))
 await assert.rejects(enqueue(db,{...job,run:'ask-test'}))
 const s=await worker.fetch(new Request('https://lab/stage1/state?run=job-test'),{BUCKET:db})
 assert.equal((await s.json()).question,job.question)
})
test('concurrent submissions, resume and skip terminal states',async()=>{
 const db=bucket()
 await Promise.all([job,{...job,run:'job-two'}].map(x=>enqueue(db,x)))
 for(const status of ['open','completed']){
   await db.put('stage1/nvda/'+job.run,JSON.stringify({...job,status}))
   assert.equal((await next(db)).run,status==='open'?job.run:'job-two')
 }
 await enqueue(db,{...job,run:'job-three'})
 assert.equal((await lookup(db,job.run)).status,'completed')
})
