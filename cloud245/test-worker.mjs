import {test} from 'node:test'
import assert from 'node:assert/strict'
import {handle} from './worker.mjs'
class Bucket {
  count=0
  async get(){const data=this.data;return data?{etag:String(this.count),json:async()=>JSON.parse(data)}:null}
  async put(key,body,{onlyIf:q}){
    if(q.etagMatches!==undefined?q.etagMatches!==String(this.count):this.count!==0)return null
    this.data=body
    return {etag:String(++this.count)}
  }
}
const step=(revision,choice)=>({action:'step',revision,choice_json:JSON.stringify(choice),reason:'Fixture'})
const calc=step(0,{name:'calc',args:{expression:'7+3',values:{}}})
test('only one writer obtains the first reservation',async()=>{
 const db=new Bucket()
 const responses=await Promise.allSettled([handle(db,calc),handle(db,calc)])
 assert.equal(responses.filter(r=>r.status==='fulfilled').length,1)
 const replay=await handle(db,calc)
 assert.equal(replay.cached,true)
 assert.equal(replay.attempts,1)
 await assert.rejects(handle(db,{...calc,reason:'different'}),/conflict/)
 await assert.rejects(handle(db,step(1,{text:'wrong [e9]'})),/invalid evidence/)
 const done=await handle(db,step(1,{text:'10 [e1]'}))
 assert.equal(done.envelope.decision.summary,'10 [e1]')
 assert.equal(done.envelope.usage.ai_credits,0)
 assert.deepEqual(done,await handle(db,{action:'read'}))
 await assert.rejects(handle(db,step(2,{text:'New [e1]'})),/conflict/)
})
test('external request denied and 12-attempt cap enforced',async()=>{
 const db=new Bucket()
 await assert.rejects(handle(db,step(0,{name:'provider',args:{}})),/unsupported/)
 const s=await handle(db,{action:'read'})
 assert.equal(s.attempts,0)
 db.data=JSON.stringify({...s,attempts:12})
 await assert.rejects(handle(db,calc),/budget/)
})
test('expired reservation may only resume identical local operation',async()=>{
 const db=new Bucket()
 const state=await handle(db,{action:'read'})
 const sig=JSON.stringify([JSON.parse(calc.choice_json),calc.reason])
 db.data=JSON.stringify({...state,attempts:1,pending:{sig,start:0}})
 await assert.rejects(handle(db,{...calc,reason:'different'}),/pending/)
 const result=await handle(db,calc)
 assert.equal(result.evidence_count,1)
 assert.equal(result.attempts,2)
})
test('50 closes, original handoff, restored journal and terminal evidence',async()=>{
 const db=new Bucket()
 const s=await handle(db,step(0,{name:'returns_risk',args:{window:50}}))
 assert.match(s.history[0].answer,/49 daily returns/)
 const d=await handle(db,step(1,{name:'delegate',sources:['sec','news'],args:{agent:'equity',task:'Evaluate current issuer concentration.',evidence:['e1']},report:'The historical window [e1] does not establish concentration.'}))
 assert.equal(d.history[1].delegation.agent,'equity')
 const done=await handle(db,step(2,{text:'Check disclosure [e2] against returns [e1].'}))
 assert.equal(done.envelope.routing[1].kind,'delegate')
 assert.equal(done.envelope.evidence[1].uri,done.input.sources.sec.url)
 assert.deepEqual(done,await handle(db,{action:'read'}))
})
