// Direct checks on the integrated adapter with an in-memory single-writer store.
import assert from 'node:assert/strict'
import {test} from 'node:test'
import {audit,reconcile} from '../../cloud2432/lib/tauric32/audit.mjs'
const accession='0000000001-26-000001'
const tags=['Assets','Revenues','NetIncomeLoss']
function fixture({id=accession,first=30,last=31,ai=0,initialAI=0,allowance=3000,change=()=>{},instrument={key:'security:NVDA'},failAt=0}={}){
  const report={instrumentKey:'security:NVDA',status:'finished',attempts:30,stages:[0,10,20].map(data=>({before:{data,ai:0},after:{data:data+10,ai:0}})),coverage:{filing:{accession:id}}}
  const memory=new Map()
  const calls=[]
  const BUCKET={
    async get(k){
      if(k.endsWith('/report'))return {json:async()=>report}
      if(memory.has(k))return {json:async()=>JSON.parse(memory.get(k))}
      return null
    },
    async put(k,v,options){
      if(options?.onlyIf?.etagDoesNotMatch==='*'&&memory.has(k))return null
      memory.set(k,v)
      return {}
    }
  }
  const send=async url=>{
    calls.push(url)
    if(calls.length===failAt)throw Error('offline transport failure')
    if(url.includes('/account/usage'))return Response.json({account:{pools:[
      {id:'data',used:calls.length===1?first:last,allowance,held:0},
      {id:'ai',used:calls.length===1?initialAI:ai}
    ]}})
    const data=tags.map(tag=>({key:'us-gaap:'+tag,values:[{accession:id,
      period:{start:tag==='Assets'?null:'2026-07-27',end:'2026-10-25'},
      value:tag==='NetIncomeLoss'?-1:4,unit:{kind:'currency',currency:'USD',multiplier:1000}}]}))
    change(data,data[0].values[0])
    return Response.json({data,instrument})
  }
  return {run:(key='fixture')=>reconcile({BUCKET,TAURIC_KEY:key},send),calls,memory,report}
}

test('exact filing, signed scaled amounts and persisted cache with no credentials',async()=>{
  const {run,calls}=fixture()
  const r=await run()
  assert.equal(r.status,'complete')
  assert.equal(r.accession,accession)
  assert.deepEqual(r.facts,{Assets:4000,Revenues:4000,NetIncomeLoss:-1000})
  assert.deepEqual(await run(''),{...r,cached:true})
  assert.equal(calls.length,3)
})
test('missing key, missing or malformed accession never reserve or fetch',async()=>{
  for(const id of [null,'','junk',[accession],accession]){
    const {run,calls,memory,report}=fixture({id})
    if(id===null)delete report.coverage.filing.accession
    assert.equal((await run(id===accession?'':'fixture')).error,id===accession?'missing_audit':'invalid_accession')
    assert.equal(calls.length+memory.size,0)
  }
})
for(const [name,change] of Object.entries({
  'missing fact ID':(_,v)=>delete v.accession,
  'different filing':(_,v)=>v.accession='0000000001-26-000002',
  'wrong period':(_,v)=>v.period.end='2026-10-24',
  'wrong currency':(_,v)=>v.unit.currency='EUR',
  'duplicate fact':data=>data.push(data[0]),
  'overflow':(_,v)=>v.value=1e308,
  'null amount':(_,v)=>v.value=null
})){
  test('omit ambiguous or invalid amount: '+name,async()=>{
    const {run,calls}=fixture({change})
    const r=await run()
    assert.equal(r.status,'partial')
    assert.ok(!Object.hasOwn(r.facts,'Assets'))
    assert.equal((await run()).error,'unverified_cache')
    assert.equal(calls.length,3)
  })
}
for(const [name,options,n] of [
  ['AI changed before lookup',{initialAI:1},1],['AI changed after lookup',{ai:1},3],
  ['counter rollback',{last:29},3],['supplement starts below prior meter',{first:29},1],
  ['contradictory instrument',{instrument:{key:'security:MSFT'}},3],['missing instrument',{instrument:null},3],['quota exhausted',{allowance:30},1],
  ['cap exhausted',{first:100},1],['cap crossed',{last:101},3],
  ['fractional data',{last:31.5},3],['interrupted final meter',{failAt:3},3]
]){
  test('stop with no replay: '+name,async()=>{
    const {run,calls}=fixture(options)
    const r=await run()
    assert.equal(r.status,'stopped')
    assert.deepEqual(r.facts,{})
    assert.equal((await run()).status,'stopped')
    assert.equal(calls.length,n)
  })
}
test('reject stale, malformed or unmetered cached supplements without recharging',async()=>{
  const {memory,run,calls}=fixture()
  const r=await run()
  const key=[...memory.keys()].find(k=>k.endsWith('/result'))
  for(const delta of [{instrumentKey:'security:MSFT'},{instrumentKey:undefined},
    {dataBefore:29,dataAfter:30,dataDelta:1},{accession:undefined},{accession:'0000000001-26-000002'},
    {aiDelta:1},{aiAfter:1},{dataBefore:undefined},{dataAfter:120,dataDelta:90},
    {facts:{...r.facts,Revenues:null}}]){
    memory.set(key,JSON.stringify({...r,...delta}))
    assert.deepEqual(await run(),{status:'stopped',error:'unverified_cache',cached:true})
  }
  assert.equal(calls.length,3)
})
test('concurrent requests reserve once and allow an exact 100-credit ceiling',async()=>{
  const {run,calls}=fixture({first:99,last:100})
  const pair=await Promise.all([run(),run()])
  assert.ok(pair.some(r=>r.error==='reserved'))
  assert.ok(pair.some(r=>r.status==='complete'))
  assert.equal(calls.length,3)
})
test('each recorded stage and both counters are checked before reservation',async()=>{
  for(const alter of [
    s=>s.pop(),s=>s[1].before.data--,s=>s[1].after.data=9,s=>s[2].before.ai++,
    s=>s[1].after.ai++,s=>delete s[2].after,s=>s[2].after.data=100
  ]){
    const {report,run,calls,memory}=fixture()
    alter(report.stages)
    assert.match((await run()).error,/^(missing_audit|meter_conflict)$/)
    assert.equal(calls.length+memory.size,0)
  }
})

test('initial audit stops on meter rollback, unexpected AI and mismatched identity',async()=>{
  for (const [meter,identity,expected] of [
    [[0,3,2],'NVDA','counter'],[[0,3,3],'NVDA','counter'],[[0,3,3],'MSFT','stopped']]){
    const day='2026-12-24',bar={date:day,close:140,volume:10}
    const local=async()=>({bars:[{...bar,day}],indicators:{rsi_14:41}})
    const env={TAURIC_KEY:'fixture',BUCKET:{async get(){return null},async put(){return {}}}}
    let n=0
    const send=async url=>{
      if(url.includes('/account/usage')){
        const used=meter[n++]
        return Response.json({account:{pools:[{id:'data',used,allowance:3000,held:0},
          {id:'ai',used:n===3&&meter[2]===3&&identity==='NVDA'?1:0}]}})
      }
      const key='security:'+(url.includes('financials')?identity:'NVDA')
      return Response.json({instrument:{key,currency:'USD'},data:[bar],price:140,rsi:41,through:day})
    }
    const result=await audit(env,local,send)
    assert.equal(result.status,expected)
    assert.equal(n,3)
    if(expected==='counter')assert.equal(result.attempts,6)
  }
})

test('a cached finished audit with a regressing ledger cannot be reused or recharged',async()=>{
  const {report}=fixture()
  report.stages[2].before.data=19
  const BUCKET={async get(){return {json:async()=>report}},put:assert.fail}
  const result=await audit({BUCKET,TAURIC_KEY:'fixture'},assert.fail,assert.fail)
  assert.deepEqual(result,{status:'stopped',error:'unverified_cache',cached:true})
})

test('unlabelled or mismatched historical audit cannot authorize an SEC lookup',async()=>{
  for(const key of [undefined,'security:MSFT']){
    const {report,run,calls,memory}=fixture()
    report.instrumentKey=key
    assert.equal((await run()).error,'unverified_instrument')
    assert.equal(calls.length+memory.size,0)
  }
})
