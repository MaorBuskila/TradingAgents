import {test} from 'node:test'
import assert from 'node:assert/strict'
import worker from '../engine/worker.mjs'
import {start,read} from '../engine/session.mjs'
import archive from '../../cloud245/private/input.json' with {type:'json'}
import {drive} from './drive.mjs'

// Protocol fixtures only. No network, model call, credentials or remote bucket.
class Bucket extends Map {
  async put(key,data,{onlyIf:q}={}){
    const current=this.get(key)
    if(q&&(q.etagMatches!==undefined?q.etagMatches!==current?.etag:current))return null
    const value={etag:crypto.randomUUID(),json:async()=>JSON.parse(data)}
    this.set(key,value)
    return value
  }
}
async function fixture(){
  const db=new Bucket(),run='nvda-host-test'
  const {input_id:inputId}=await start(db,{run,symbol:'NVDA',question:'Test the protocol'},
    async()=>({...archive,dataQuality:{asOf:'2026-12-25T12:00:00Z',priceFinal:false,requests:0,mode:'historical'}}))
  const call=async args=>{
    const p=JSON.parse(args.choice_json)
    assert.equal(p.stage1,true)
    assert.equal(p.op,args.action)
    assert.equal(p.run,run)
    const body=JSON.stringify({id:1,jsonrpc:'2.0',method:'tools/call',
      params:{name:'nvda245_research',arguments:args}})
    const response=await worker.fetch(new Request('https://lab/mcp',{method:'POST',body}),{BUCKET:db})
    return (await response.json()).result
  }
  return {run,call,inputId,db}
}
const propose=choice=>({choice,reason:'Fixture'})
const tool=()=>propose({name:'returns_risk',window:10})
const finish=()=>propose({text:'Fixture [e1]'})
test('resume after delegation with separate callbacks and final read',async()=>{
  const f=await fixture()
  const first=await drive({...f,choose:async()=>propose({name:'delegate',agent:'risk',
    task:'Evaluate dispersion',sources:['prices']})})
  assert.equal(first.reason,'awaiting risk')
  const second=await drive({...f,delegate:async state=>{
    assert.equal(state.assignment.agent,'risk')
    return state.evidence_count?propose({name:'submit',text:'Fixture [e1]'}):tool()
  },choose:async state=>{
    assert.equal(state.history.at(-1).delegation.agent,'risk')
    return propose({text:'Fixture [e2]'})
  }})
  assert.equal(second.reason,'completed')
  assert.equal(second.state.attempts,4)
  assert.deepEqual((await drive({...f,choose:assert.fail})).state,second.state)
})
for(const lost of ['before','after'])test('lost reply '+lost+' commit',async()=>{
  const f=await fixture(),writes=[],journal=new Map()
  let calls=0
  const r=await drive({...f,journal,choose:async()=>++calls===1?tool():finish(),
    call:async args=>{
      if(args.action==='step'){
        writes.push(args.choice_json)
        if(writes.length===1){
          if(lost==='after')await f.call(args)
          throw Error('transport')
        }
      }
      return f.call(args)
    }})
  assert.equal(r.reason,'completed')
  assert.equal(calls,2)
  assert.equal(journal.size,0)
  assert.equal(r.state.attempts,2)
  if(lost==='before')assert.equal(writes[0],writes[1])
  else assert.equal(writes.length,2)
})
test('persistent journal recovers without another model choice',async()=>{
  const f=await fixture(),journal=new Map()
  await assert.rejects(drive({...f,journal,choose:tool,call:args=>{
    if(args.action==='step')throw Error('offline')
    return f.call(args)
  }}),/offline/)
  assert.equal(journal.size,1)
  const r=await drive({...f,journal,choose:assert.fail,limit:1})
  assert.equal(r.reason,'host limit')
  assert.equal(r.state.attempts,1)
  assert.equal(journal.size,0)
})
test('reject changed identity, wrong budget, prewritten answer and stale revision',async()=>{
  const f=await fixture()
  await assert.rejects(drive({...f,inputId:'different',choose:assert.fail}),/changed input/)
  await assert.rejects(drive({...f,limit:19}),/invalid host limit/)
  await assert.rejects(drive({...f,choose:()=>propose({report:'text'})}),/invalid model choice/)
  await assert.rejects(drive({...f,choose:async()=>{
    await drive({...f,limit:1,choose:tool})
    return propose({name:"returns_risk",window:11})
  }}),/revision conflict/)
  assert.equal((await read(f.db,f.run)).attempts,1)
})
