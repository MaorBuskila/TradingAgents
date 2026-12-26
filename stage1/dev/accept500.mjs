import test from 'node:test'
import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
import {resolve} from 'node:path'
import worker from '../engine/worker.mjs'
import {research500} from '../host/bars500.mjs'
import {previousSession} from '../data/collect.mjs'

test('Dev stored sessions → five MCP pages → lab → 499 returns and immutable report',async t=>{
 const {handleMcp}=await import(pathToFileURL(resolve(process.argv[2],'lib/alpaca/mcp.mjs')))
 t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-12-29T02:30:00Z')})
 const net=t.mock.method(globalThis,'fetch',async()=>new Response(null,{status:403}))
 const bar=(day,close)=>({day,open:100,high:110,low:95,close,volume:15000})
 const rows=[]
 for(let d='2026-12-23';rows.length<500;d=previousSession(d))rows.unshift(bar(d,100+rows.length%4))
 const samples=['2026-12-24','2026-12-28'].map((day,i)=>{
   const started=['2026-12-25T01:40:00Z','2026-12-29T01:40:00Z'][i]
   return {day,phase:'late',payload:JSON.stringify([{started,captured:started,requests:1,bars:{NVDA:bar(day,104+i)}}])}
 })
 const DB={prepare(sql){assert.match(sql,/^SELECT /);return {bind:()=>({sql})}},
   batch:async()=>[{success:true,results:[{symbol:'NVDA',bars:JSON.stringify(rows)}]},{success:true,results:samples}]}
 const BUCKET=new Map()
 BUCKET.put=async(k,v,{onlyIf:q}={})=>{
   if(q&&(q.etagMatches?q.etagMatches!==BUCKET.get(k)?.etag:BUCKET.has(k)))return null
   const file={etag:crypto.randomUUID(),json:async()=>JSON.parse(v)}
   BUCKET.set(k,file);return file
 }
 const rpc=async(name,args)=>{
  const req=new Request('https://fixture.invalid/mcp',{method:'POST',headers:{'oai-authenticated-user-id':'fixture','content-type':'application/json'},
    body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}})})
  const r=name==='nvda245_research'?await worker.fetch(req,{BUCKET}):await handleMcp(req,{DB})
  return (await r.json()).result
 }
 const call=a=>rpc('nvda245_research',a)
 const run='bars-integration'
 let reads=0
 const opts={run,question:'Risk?',getBars:args=>{reads++;return rpc('get_stored_alpaca_bars',args)},call,
   choose:s=>({reason:'fixture',choice:s.revision?{text:'Fixture [e1]'}:{name:'returns_risk',window:500}})}
 const r=await research500(opts)
 assert.equal(r.reason,'completed')
 assert.equal(r.state.input.bars.at(-1).day,'2026-12-28')
 assert.equal(r.state.input.window,500)
 assert.match(r.state.history[0].answer,/499 daily returns/)
 const again=await research500({...opts,choose:assert.fail})
 assert.deepEqual(again.state,r.state)
 assert.equal(reads,5)
 // Exercise the browser action and MCP continuation on the same R2 state.
 assert.equal(net.mock.callCount(),0)
 const ask='ask-fixture'
 const submit=async()=>worker.fetch(new Request('https://fixture.invalid/stage1/start',{
  method:'POST',headers:{origin:'https://fixture.invalid','content-type':'application/json'},
  body:JSON.stringify({mode:'research',run:ask,symbol:'NVDA',question:'Price risk?'})}),{BUCKET})
 const initial=await (await submit()).json()
 assert.equal(net.mock.callCount(),1)
 assert.equal(net.mock.calls[0].arguments[0],'https://data.sec.gov/api/xbrl/companyfacts/CIK0001045810.json')
 assert.equal(initial.input.history50.length,500)
 assert.equal(initial.input.dataQuality.secStatus,'archive')
 assert.equal(initial.input.priceId,r.state.input.priceId)
 const act=async (revision,choice)=>JSON.parse((await call({action:'step',choice_json:JSON.stringify({
  run:ask,stage1:true,op:'step',actor:'manager',reason:'test',revision,choice})})).content[0].text)
 assert.equal((await act(0,{name:'returns_risk',window:500})).revision,1)
 const final=await act(1,{text:'Historical [e1]'})
 assert.equal(final.status,'completed')
 const page=await (await worker.fetch(new Request('https://fixture.invalid/stage1/state?run='+ask),{BUCKET})).json()
 assert.deepEqual(page.envelope.decision,final.envelope)
 assert.equal((await (await submit()).json()).revision,2)
 const audit=JSON.parse((await call({action:'read',choice_json:JSON.stringify({run,stage1:true,op:'audit'})})).content[0].text)
 assert.equal(audit.trading_approved,false)
 assert.equal(audit.usage.data_credits+audit.usage.ai_credits+audit.usage.requests,0)
})
