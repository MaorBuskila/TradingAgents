// Offline acceptance boundary for the existing NVDA supplement only.
// Report-level checks cannot recover discarded raw provenance or prove total spend.
import {reconcile} from '../../cloud2432/lib/tauric32/audit.mjs'
import {test} from 'node:test'
import assert from 'node:assert/strict'

const id = '0000000001-26-000001'
const tags = ['Assets','Revenues','NetIncomeLoss']
function acceptable(result, expected) {
  return /^\d{10}-\d{2}-\d{6}$/.test(expected ?? '') &&
    result.status === 'complete' && result.accession === expected &&
    result.aiDelta === 0 && Number.isSafeInteger(result.dataDelta) &&
    result.dataDelta >= 0 && result.dataDelta <= 100 &&
    tags.every(k => Number.isFinite(result.facts?.[k]))
}

async function probe({missing=false, ai=0, amount=10}={}) {
  const accession = missing ? undefined : id
  const report = {status:'finished', attempts:30, stages:[{before:{data:0,ai:0}}],
    coverage:{filing:{accession}}}
  const store = new Map()
  const BUCKET = {
    async get(k) {return k.endsWith('report') ? {json:async()=>report} : null},
    async put(k,v) {store.set(k,v); return true}
  }
  let calls = 0
  const transport = async url => {
    calls++
    if (url.includes('/account/usage')) return Response.json({account:{pools:[
      {id:'data',used:30,allowance:3000,held:0},{id:'ai',used:calls===1?0:ai}]}})
    return Response.json({data:tags.map(tag=>({key:'us-gaap:'+tag,values:[{
      accession, period:{start:tag==='Assets'?null:'2026-07-27',end:'2026-10-25'},
      unit:{kind:'currency',currency:'USD',multiplier:10},value:amount
    }]}))})
  }
  const result = await reconcile({BUCKET,TAURIC_KEY:'fixture'},transport)
  return JSON.parse(JSON.stringify(result))
}

test('accept intact control only with matching report ID and bounded counter',async()=>{
  const r=await probe()
  assert.ok(acceptable(r,id))
  assert.ok(!acceptable(r,'0000000001-26-000002'))
  for (const dataDelta of [-1,101,null]) assert.ok(!acceptable({...r,dataDelta},id))
})
for (const options of [{missing:true},{ai:1},{amount:1e308}]) {
  test('reject supplement '+JSON.stringify(options),async()=>{
    const r=await probe(options)
    assert.equal(acceptable(r,id),false)
    console.log('Adapter status',r.status)
  })
}
