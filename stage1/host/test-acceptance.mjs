// Offline full protocol. The model callbacks and network responses are fixtures.
import test from 'node:test'
import assert from 'node:assert/strict'
import {research} from './research.mjs'
import worker from '../engine/worker.mjs'
import {lastSession} from '../data/collect.mjs'
import {companyFactsUrl} from '../data/filing.mjs'

test('new window and 10-Q through MCP, lost reply and stable page state',async t=>{
 t.mock.timers.enable({apis:['Date'],now:Date.parse('2027-12-31T23:31:00Z')})
 const run='nvda-accept',question='Review NVDA evidence',data=new Map()
 const env={BUCKET:{get:k=>data.get(k),put(k,body,{onlyIf:q}={}){
   const current=data.get(k)
   if(q&&(q.etagMatches!==undefined?q.etagMatches!==current?.etag:current))return null
   const obj={etag:crypto.randomUUID(),json:async()=>JSON.parse(body)}
   data.set(k,obj)
   return obj
 }}}
 const dates=[]
 for(let d='2027-12-31';dates.length<500;d=lastSession(Date.parse(d)))dates.push(d)
 const fmt=d=>new Date(d).toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric',timeZone:'UTC'})
 const row={form:'10-Q',start:'2027-01-25',end:'2027-04-25',filed:'2027-05-25',accn:'0001045810-27-000088'}
 const metric=val=>({units:{USD:[{...row,val}]}})
 const facts={cik:1045810,facts:{'us-gaap':{Revenues:metric(20000000),NetIncomeLoss:metric(4000000)}}}
 const quote=Object.fromEntries(['open','close','low','high','volume'].map(k=>[k,Array(500).fill(100)]))
 const series={timestamp:dates.map(d=>Date.parse(d)/1000+50400).reverse(),indicators:{quote:[quote]},
  meta:{symbol:'NVDA',currency:'USD',exchangeTimezoneName:'America/New_York',dataGranularity:'1d'}}
 let requests=0
 t.mock.method(globalThis,'fetch',async url=>{
  requests++
  if(url===companyFactsUrl)return Response.json(facts)
  if(url.includes('yahoo'))return Response.json({chart:{result:[series]}})
  if(url.includes('nasdaq'))return Response.json({data:{symbol:'NVDA',tradesTable:{rows:['12/31/2027','12/30/2027'].map(date=>({date,close:'$100'}))}}})
  return new Response(null,{status:503})
 })
 let lost=false
 const call=async args=>{
  const body=JSON.stringify({id:1,jsonrpc:'2.0',method:'tools/call',params:{name:'nvda245_research',arguments:args}})
  const response=await worker.fetch(new Request('https://lab/mcp',{method:'POST',body}),env)
  const {result}=await response.json()
  if(!lost&&JSON.parse(args.choice_json).op==='step'&&!result.isError){lost=true;throw Error('lost reply')}
  return result
 }
 const open=async url=>{
  requests++
  if(url===companyFactsUrl)return JSON.stringify(facts)
  return 'NVIDIA (NVDA)\n'+dates.slice(0,50).map((d,j)=>'L'+j+': '+fmt(d)+' | 100 | 100 | 100 | 100 |').join('\n')
 }
 const choose=s=>({reason:'fixture',choice:s.revision===0?{name:'returns_risk',window:20}:
  s.revision===1?{name:'calc',args:{expression:'4/20'},sources:['sec']}:{text:'Fixture [e1] [e2]'}})
 const a=await research({run,question,call,open,choose})
 assert.equal(a.reason,'completed')
 assert.equal(a.state.input.sources.sec.accession,row.accn)
 assert.equal(a.state.input.dataQuality.priceFinal,true)
 assert.equal(a.state.input.dataQuality.requests,requests)
 assert.equal(a.state.attempts,3)
 assert.ok(lost)
 const refresh=async()=> (await worker.fetch(new Request('https://lab/stage1/state?run='+run),env)).json()
 const first=await refresh()
 assert.equal(first.envelope.trading_approved,false)
 assert.equal(first.envelope.evidence.length,2)
 assert.deepEqual(first.envelope.decision,a.state.envelope)
 const resumed=await research({run,question,call,open:assert.fail,choose:assert.fail})
 assert.deepEqual(resumed.state,a.state)
 assert.deepEqual((await refresh()).envelope,first.envelope)
 assert.equal(requests,7)
})
