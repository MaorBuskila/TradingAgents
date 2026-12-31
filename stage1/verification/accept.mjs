// Pass a trusted local audit.mjs. This file has no credential, storage or network dependency.
import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
import {resolve} from 'node:path'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'

const file=resolve(process.argv[2])
const sha=createHash('sha256').update(readFileSync(file)).digest('hex')
console.log('audit.mjs',sha)
globalThis.fetch=()=>{throw Error('offline')}
const {reconcile}=await import(pathToFileURL(file))
const base='engine/2432/dec24-meter2/'
const id='0001045810-26-123456'

async function exercise(test) {
  const stages=[0,10,20].map(n=>({before:{data:n,ai:0},after:{data:n+10,ai:0}}))
  if(test==='internal-rollback')stages[1].before.data=9
  if(test==='internal-ai')stages[1].after.ai=1
  const filing={accession:test==='no-id'?undefined:id}
  const store=new Map([[base+'report',JSON.stringify({status:'finished',instrumentKey:test==='legacy'?undefined:test==='prior-issuer'?'security:MSFT':'security:NVDA',attempts:30,coverage:{filing},stages})]])
  const env={TAURIC_KEY:'fixture',BUCKET:{
    get:async k=>store.has(k)?{json:async()=>JSON.parse(store.get(k))}:null,
    async put(k,v,q){if(q?.onlyIf&&store.has(k))return null;store.set(k,v);return true}
  }}
  let requests=0,financials=0
  async function send(url){
    requests++
    if(url.includes('/account/usage')){
      const used=(test==='rollback'?5:30)+financials
      return Response.json({account:{pools:[
        {id:'data',used,allowance:3000,held:0},{id:'ai',used:test==='changed-ai'?financials:0}
      ]}})
    }
    assert.match(url,/financials/)
    financials++
    const instrument={key:test==='issuer'?'security:MSFT':'security:NVDA',currency:'USD'}
    const data=['Assets','Revenues','NetIncomeLoss'].map(tag=>({
      key:'us-gaap:'+tag,values:[{accession:filing.accession,value:test==='overflow'?1e308:10,
        unit:{currency:'USD',kind:'currency',multiplier:10},
        period:{start:tag==='Assets'?null:'2026-07-27',end:'2026-10-25'}}]
    }))
    return Response.json({data,instrument})
  }
  const initial=await reconcile(env,send), calls=requests
  if(test.startsWith('cache-')){
    const key=base+'sec/result', saved=JSON.parse(store.get(key))
    if(test==='cache-issuer')saved.instrumentKey='security:MSFT'
    if(test==='cache-rollback')Object.assign(saved,{dataBefore:5,dataAfter:6,dataDelta:1})
    if(test==='cache-ai')saved.aiAfter=1
    store.set(key,JSON.stringify(saved))
  }
  const replay=await reconcile(env,send)
  assert.equal(requests,calls,'redispatched during replay')
  const ok=result=>result.status==='complete'
  if(test==='valid'||test.startsWith('cache-')){
    assert.ok(ok(initial),'valid control refused; fixture is incompatible')
    assert.equal(financials,1)
    assert.equal(initial.facts.Revenues,100)
  } else assert.ok(!ok(initial),'accepted invalid response')
  if(test==='valid')assert.ok(ok(replay),'lost valid result')
  else assert.ok(!ok(replay),'returned invalid cache')
  if(['rollback','internal-rollback','internal-ai','no-id','legacy','prior-issuer'].includes(test))
    assert.equal(financials,0,'preflight should block before data request')
}
const tests=['valid','no-id','changed-ai','overflow','rollback','issuer','internal-rollback','internal-ai',
  'cache-issuer','cache-rollback','cache-ai']
if(process.argv.includes('--int030')){
  assert.equal(sha,'59343fe2378193312e7330a68f87050608f4eb8b3709ce217cea6da140ec9ed1')
  tests.push('legacy','prior-issuer')
}
let passed=0
for(const test of tests){
  try{await exercise(test);passed++}catch(e){console.error('HOLD',test,e.message)}
}
console.log(passed+'/'+tests.length,'offline controls passed')
if(passed!==tests.length)process.exitCode=2
