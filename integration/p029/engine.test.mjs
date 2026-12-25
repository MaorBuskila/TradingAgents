// Run from the repository root. Patch a disposable copy or verify an already patched tree.
import assert from 'node:assert/strict'
import {test} from 'node:test'
import {copyFileSync, mkdirSync, mkdtempSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join, dirname, resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {execFileSync} from 'node:child_process'

async function loadCandidate(){
  const file='cloud2432/lib/tauric32/audit.mjs'
  const dir=mkdtempSync(join(tmpdir(),'int029-'))
  try{
    const candidate=join(dir,file)
    mkdirSync(dirname(candidate),{recursive:true})
    copyFileSync(file,candidate)
    const patch=resolve('integration/p029/engine.patch')
    if(process.env.INT029_PATCHED==='1'){
      execFileSync('git',['apply','--reverse','--check',patch],{cwd:dir})
    }else execFileSync('git',['apply',patch],{cwd:dir})
    return await import(pathToFileURL(candidate))
  }finally{rmSync(dir,{recursive:true,force:true})}
}
const {reconcile}=await loadCandidate()
const accession='0000000001-26-000001'
const tags=['Assets','Revenues','NetIncomeLoss']
function fixture({id=accession,first=30,last=31,ai=0,initialAI=0,allowance=3000,change=()=>{},failAt=0}={}){
  const report={status:'finished',attempts:30,stages:[{before:{data:0,ai:0}}],coverage:{filing:{accession:id}}}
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
    return Response.json({data})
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
  ['counter rollback',{last:29},3],['quota exhausted',{allowance:30},1],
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
  for(const delta of [{accession:undefined},{accession:'0000000001-26-000002'},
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
