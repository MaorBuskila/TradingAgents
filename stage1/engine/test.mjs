import {test} from 'node:test'
import assert from 'node:assert/strict'
import {start,read,step} from './session.mjs'
import {collect} from '../data/collect.mjs'
import worker from './worker.mjs'
class Bucket extends Map {
 async put(k,data,{onlyIf:q}={}){
  const etag=this.get(k)?.etag
  if(q&&(q.etagMatches!==undefined?q.etagMatches!==etag:etag))return null
  const value={etag:crypto.randomUUID(),json:async()=>JSON.parse(data)}
  this.set(k,value)
  return value
 }
}
test('pinned run, custody, concurrent replay and recovery',async()=>{
 const db=new Bucket(),run='nvda-test',p={run,symbol:'NVDA',question:'Test'}
 const offline=()=>collect({get:async()=>{throw Error()},now:Date.parse('2026-12-25T12:00Z')})
 await assert.rejects(start(db,{...p,symbol:'AMD'},offline))
 await start(db,p,offline)
 await start(db,p,()=>assert.fail())
 await assert.rejects(start(db,{...p,question:'new'}))
 const call=(revision,choice,actor='manager')=>step(db,{run,revision,choice,actor,reason:'Test'})
 const c={name:'delegate',agent:'risk',task:'Assess realized risk',sources:['prices']}
 await assert.rejects(call(0,{...c,report:'fake'}))
 assert.equal((await Promise.allSettled([call(0,c),call(0,c)])).filter(x=>x.status==='fulfilled').length,1)
 assert.equal((await call(0,c)).cached,true)
 await assert.rejects(call(1,{text:'no [e1]'}))
 await call(1,{name:'returns_risk',window:20},'risk')
 await call(2,{name:'submit',text:'Test [e1]'},'risk')
 await assert.rejects(call(3,{text:'[e3]'}))
 const done=await call(3,{text:'Summary [e2]'})
 assert.equal(done.envelope.trading_approved,false)
 assert.equal(done.envelope.price.final,false)
 assert.equal((await read(db)).status,'completed')
 const get=path=>worker.fetch(new Request('https://lab'+path),{BUCKET:db})
 for(const path of ['/','/archive','/state'])assert.equal((await get(path)).status,200)
 for(const path of ['?run=','?run=unknown'])assert.equal((await get('/stage1/state'+path)).status,404)
 for(let i=0;i<2;i++)assert.deepEqual((await (await get('/stage1/state?run='+run)).json()).envelope,done.envelope)
})
