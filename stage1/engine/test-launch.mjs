import test from 'node:test'
import assert from 'node:assert/strict'
import worker from './worker.mjs'

test('one metrics call completes during outage and replay performs no requests',async t=>{
 t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-12-26T01:00:00Z')})
 const db=new Map(),calls=[]
 db.put=async(k,v,{onlyIf:q}={})=>{
   if(q&&(q.etagMatches?q.etagMatches!==db.get(k)?.etag:db.has(k)))return null
   const f={etag:crypto.randomUUID(),json:async()=>JSON.parse(v)}
   db.set(k,f);return f
 }
 t.mock.method(globalThis,'fetch',async url=>{calls.push(url);return new Response('',{status:403})})
 const run='metrics-accept',args={run,symbol:'NVDA',question:'NVDA metrics',mode:'metrics'}
 const invoke=async()=>worker.fetch(new Request('https://lab/stage1/start',{method:'POST',
   headers:{origin:'https://lab','content-type':'application/json'},body:JSON.stringify(args)}),{BUCKET:db})
 const s=await (await invoke()).json()
 assert.equal(s.status,'completed')
 assert.equal(s.input.dataQuality.mode,'historical')
 assert.equal(s.envelope.usage.requests,calls.length)
 assert.ok(calls.some(u=>u.includes('submissions'))&&calls.some(u=>u.includes('chartexchange')))
 assert.equal(s.envelope.usage.data_credits+s.envelope.usage.ai_credits,0)
 const count=calls.length
 assert.deepEqual((await (await invoke()).json()).envelope,s.envelope)
 assert.equal(calls.length,count)
 args.mode='start'
 assert.equal((await invoke()).status,409)
})
