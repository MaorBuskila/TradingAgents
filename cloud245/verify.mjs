import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {handle} from './worker.mjs'
import {project} from './contract.mjs'
const read=n=>JSON.parse(readFileSync(new URL('./private/'+n+'.json',import.meta.url)))
const snapshot=read('result'), actions=read('actions')
const bucket={
 n:0,
 async get(){const data=this.data;return data?{etag:String(this.n),json:async()=>JSON.parse(data)}:null},
 async put(k,data,{onlyIf:q}){
  if(q.etagMatches!==undefined?q.etagMatches!==String(this.n):this.n!==0)return null
  this.data=data
  return {etag:String(++this.n)}
 }
}
assert.equal(snapshot.status,'completed')
assert.equal(snapshot.revision,actions.length)
assert.equal(snapshot.input_id,read('input').manifest)
assert.equal(snapshot.history.length,actions.length)
assert.equal(snapshot.attempts<=12,true)
assert.equal(snapshot.budget.provider_credits,0)
assert.equal(snapshot.budget.ai_credits,0)
const recorded=[]
for(const [i,action] of actions.entries()){
 const result=await handle(bucket,action)
 const t=result.history.at(-1), original=snapshot.history[i]
 assert.equal(result.revision,i+1)
 assert.equal(t.answer,original.answer)
 assert.equal(t.reason,original.reason)
 assert.deepEqual(t.delegation,original.delegation)
 recorded.push({...t,created:original.created})
}
const envelope=project({...snapshot,input:read('input'),history:recorded})
assert.deepEqual(envelope.decision,snapshot.envelope.decision??snapshot.envelope)
assert.equal(envelope.evidence.length,snapshot.evidence_count)
process.stdout.write(JSON.stringify(envelope))
