import {probe} from './index.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
const db=new Map()
const env={BUCKET:{async get(k){const v=db.get(k);return v&&{etag:v.etag,json:async()=>JSON.parse(v.data)}},async put(k,data,{onlyIf}){if(db.get(k)?.etag!==onlyIf.etagMatches)return null;const v={etag:crypto.randomUUID(),data};db.set(k,v);return v}}}
const step=(run,revision,choice)=>probe(env,{run,revision,action:'step',choice_json:JSON.stringify(choice)})
const calc={name:'calc',args:{expression:'(141.83/140.81-1)*100'}}
const risk={name:'returns_risk',args:{series:[{label:'NVDA',dates:['2026-12-23','2026-12-24'],values:[140.81,141.83]}]}}
for(const [run,a,b] of [['a',risk,calc],['b',calc,risk]])test('tool order '+run,async()=>{
 const one=await step(run,0,a)
 assert.equal(one.evidence,1)
 assert.ok((await step(run,0,a)).rejected)
 assert.deepEqual(await probe(env,{run,action:'read'}),one)
 assert.equal((await step(run,1,b)).evidence,2)
 await assert.rejects(step(run,2,{text:'invalid [e8]'}))
 const final=await step(run,2,{text:'Wait [e1] [e2]'})
 assert.equal(final.turns,3)
 assert.equal(final.status,'completed')
 assert.ok((await step(run,3,a)).rejected)
})
test('single commit race',async()=>{
 const pair=await Promise.all([step('c',0,calc),step('c',0,risk)])
 assert.equal(pair.filter(x=>x.rejected).length,1)
})
test('use previous evidence after serialization',async()=>{
 await step('d',0,calc)
 const two=await step('d',1,{name:'calc',args:{expression:'x*100',values:{x:{ref:'e1',path:'value'}}}})
 assert.match(two.history[1].answer,/72.438/)
})
