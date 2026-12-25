import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { handleMcp } from '../lib/alpaca/mcp.mjs'
import { SYMBOLS } from '../lib/alpaca/adapter.mjs'

const read='get_dev_alpaca_panel', check='check_dev_alpaca_50'
const progress='get_v2312_progress', collect='collect_v2312_session'
const inputs='get_v2312_agent_inputs', role='get_v2312_role_input'
const secret='MCP-TEST-CREDENTIAL'
const withKeys={APCA_API_KEY_ID:'TEST-ONLY',APCA_API_SECRET_KEY:secret}
const call=(name,args={})=>({method:'tools/call',params:{name,arguments:args}})
async function send(env,fields,signed=true) {
  const headers={'content-type':'application/json'}
  if(signed)headers['oai-authenticated-user-id']='owner-test'
  const request=new Request('https://example.invalid/mcp',{method:'POST',headers,
    body:typeof fields==='string'?fields:JSON.stringify({jsonrpc:'2.0',id:'sample-id',...fields})})
  const response=await handleMcp(request,env)
  assert.match(response.headers.get('cache-control'),/no-store/)
  const raw=await response.text()
  assert.ok(!raw.includes(secret))
  assert.ok(!raw.includes('owner-test'))
  if(response.status===401){ assert.equal(raw,'');return null }
  assert.equal(response.status,200)
  const result=JSON.parse(raw)
  assert.equal(result.jsonrpc,'2.0')
  return result
}
function unpack(reply,failed=false) {
  assert.equal(reply.id,'sample-id')
  assert.equal(reply.result.isError,failed)
  const [item]=reply.result.content
  assert.equal(item.type,'text')
  return JSON.parse(item.text)
}
function dbEnv(t) {
  const db=new DatabaseSync(':memory:')
  db.exec('CREATE TABLE alpaca_check(id INTEGER PRIMARY KEY,generation INTEGER,blocked_until INTEGER,latest TEXT,usable TEXT)')
  t.after(()=>db.close())
  return {DB:{prepare(sql) {
    const stmt=db.prepare(sql)
    return {first:async()=>stmt.get(),bind:(...args)=>({first:async()=>stmt.get(...args)})}
  }}}
}

test('stateless discovery of the two original tools and ten restricted research tools',async()=>{
  assert.deepEqual((await send(null,{method:'server/discover'},false)).result,
    {supportedVersions:['2026-07-28'],capabilities:{tools:{}}})
  const tabs=(await send(null,{method:'tools/list'},false)).result.tools
  assert.deepEqual(tabs.map(tab=>tab.name),[read,check,progress,collect,inputs,role,'get_v2313_coverage','get_v2313_agent_inputs','get_v2313_role_input','collect_v2313_research','advance_v2317_brief','get_v2320_performance'])
  for(const tab of tabs.slice(0,4))assert.deepEqual(tab.inputSchema,{type:'object',properties:{},additionalProperties:false})
  assert.equal(tabs[0].annotations.readOnlyHint,true)
  assert.equal(tabs[1].annotations.readOnlyHint,false)
  assert.deepEqual(tabs.map(tab=>tab.annotations.readOnlyHint),[true,false,true,false,true,true,true,true,true,false,false,true])
  assert.deepEqual(tabs[4].inputSchema.properties.symbol.enum,SYMBOLS)
  assert.deepEqual(tabs[5].inputSchema.required,['symbol','role','priceId'])
  assert.equal(tabs[5].inputSchema.properties.role.enum.length,12)
})
test('unauthenticated calls have no output or database access',async()=>{
  let accesses=0
  const denied={get DB(){accesses++}}
  for(const name of [read,check,progress,collect,inputs,role,'get_v2313_coverage','get_v2313_agent_inputs','get_v2313_role_input','collect_v2313_research','advance_v2317_brief','get_v2320_performance'])assert.equal(await send(denied,call(name),false),null)
  assert.equal(accesses,0)
})
test('unknown operations and all attempted arguments have no effects',async()=>{
  let accesses=0
  const denied={get DB(){accesses++}}
  for(const args of [null,[],1,{symbol:'NVDA'},{time:'today'},{url:'https://example.invalid'},{key:secret}]) {
    assert.equal((await send(denied,call(check,args))).error.code,-32602)
  }
  assert.equal((await send(denied,{method:'tools/call',params:{name:check,url:secret}})).error.code,-32602)
  assert.equal((await send(denied,call('unknown'))).error.code,-32602)
  assert.equal((await send(denied,{method:'unknown'})).error.code,-32601)
  assert.equal(accesses,0)
})
test('rejects wrong HTTP methods, malformed, oversized, or missing-id requests',async()=>{
  const res=await handleMcp(new Request('https://example.invalid/mcp'),{})
  assert.equal(res.status,405)
  assert.match(res.headers.get('cache-control'),/no-store/)
  assert.equal((await send({},'!')).error.code,-32700)
  assert.equal((await send({},' '.repeat(40000))).error.code,-32700)
  assert.equal((await send({},{...call(check),id:undefined})).error.code,-32600)
})
test('missing credentials and missing storage are explicit sanitized errors',async t=>{
  const env=dbEnv(t)
  for(const name of [read,check]) {
    const out=unpack(await send(env,call(name)),true)
    assert.equal(out.error,'missing_credentials')
    assert.equal(out.symbols.length,50)
    assert.equal(out.last,null)
    assert.equal(unpack(await send(withKeys,call(name)),true).error,'storage_unavailable')
  }
  const failing={...withKeys,get DB(){throw Error(secret)}}
  assert.equal(unpack(await send(failing,call(check)),true).error,'diagnostic_unavailable')
})
test('one offline mock provider read, persisted panel readback, no second attempt during cooldown',async t=>{
  const env={...dbEnv(t),...withKeys}
  let calls=0
  const bar={o:10,c:11,h:11.1,l:9,v:8,t:'2026-12-23T05:00:00Z'}
  t.mock.method(globalThis,'fetch',async()=>{
    calls++
    return Response.json({bars:Object.fromEntries(SYMBOLS.map(sym=>[sym,[bar]]))})
  })
  assert.equal(unpack(await send(env,call(read))).last,null)
  assert.equal(calls,0)
  const out=unpack(await send(env,call(check)))
  assert.equal(out.last.status,'ok')
  assert.equal(out.last.rows.length,50)
  assert.deepEqual(unpack(await send(env,{method:'tools/call',params:{name:read,_meta:{}}})),out)
  assert.equal(unpack(await send(env,call(check)),true).error,'cooldown')
  assert.equal(calls,1)
})
test('provider authorization failure is a tool failure without an upstream body',async t=>{
  const env={...dbEnv(t),...withKeys}
  t.mock.method(globalThis,'fetch',async()=>new Response(secret,{status:403}))
  const out=unpack(await send(env,call(check)),true)
  assert.equal(out.error,'access_denied')
  assert.equal(out.success,null)
})

function studyEnv(t){
  const db = new DatabaseSync(':memory:')
  t.after(()=>db.close())
  db.exec(`CREATE TABLE ta_samples(slot TEXT PRIMARY KEY,day TEXT NOT NULL,phase TEXT NOT NULL,
    state TEXT NOT NULL,attempt INTEGER NOT NULL,expires INTEGER NOT NULL,token TEXT NOT NULL,
    captured TEXT,payload TEXT);
    CREATE TABLE ta_history(symbol TEXT PRIMARY KEY,bars TEXT NOT NULL,captured TEXT NOT NULL);`)
  const bars=[]
  for(let d=Date.parse('2026-12-23');bars.length<500;d-=86400000){
    const day=new Date(d)
    if([0,6].includes(day.getUTCDay()))continue
    bars.unshift({day:day.toISOString().slice(0,10),open:10,high:14,low:8,close:11,volume:500})
  }
  db.prepare('INSERT INTO ta_history VALUES(?,?,?)').run('NVDA',JSON.stringify(bars),'2026-12-24T11:00:00.000Z')
  return {...withKeys,DB:{batch:stmts=>Promise.all(stmts.map(s=>s.all())),prepare(sql){
    const stmt=db.prepare(sql)
    const bind=(...args)=>({
      async first(){return stmt.get(...args)},
      async all(){return {success:true,results:stmt.all(...args)}},
    })
    return {...bind(),bind}
  }}}
}

test('no dates, clocks, transport injection, unknown symbols or role names via tools',async()=>{
  let access=0
  const denied={get DB(){access++}}
  const valid={symbol:'NVDA',role:'market'}
  const bad=[
    [collect,{day:'2026-12-24'}],[collect,{clock:0}],[collect,{get:secret}],[progress,{date:'yesterday'}],['get_v2320_performance',{symbol:'AMD'}],
    [inputs,{symbol:'FAKE'}],[inputs,{symbol:['NVDA']}],[inputs,{symbol:'NVDA',token:secret}],
    [role,{...valid,role:'unknown'}],[role,{...valid,symbol:'OTHER'}],
    [role,{...valid,prior:null}],[role,{...valid,prior:{unknown:'BAD'}}],
    [role,{...valid,prior:{bull:['wrong']}}],[role,{...valid,apiKey:secret}],
  ]
  for(const [name,args] of bad)assert.equal((await send(denied,call(name,args))).error.code,-32602)
  assert.equal(access,0)
})
test('stored history provides the 12-role evidence graph without calling Alpaca',async t=>{
  const env=studyEnv(t)
  t.mock.method(Date,'now',()=>Date.parse('2026-12-24T16:00Z'))
  t.mock.method(globalThis,'fetch',()=>assert.fail('unexpected HTTP'))
  const summary=unpack(await send(env,call(progress)))
  assert.equal(summary.history.complete,1)
  assert.equal(summary.mode,'daily')
  const packet=unpack(await send(env,call(inputs,{symbol:'NVDA'})))
  assert.equal(packet.barCount,500)
  assert.equal(packet.roles.length,12)
  assert.equal(packet.gate,'Wait')
  const request=unpack(await send(env,call(role,{priceId:packet.price.priceId,symbol:'NVDA',role:'market'})))
  assert.equal(request.price.priceId,packet.price.priceId)
  assert.equal(unpack(await send(env,call(role,{symbol:'NVDA',role:'market',priceId:'0'.repeat(64)})),true).error,'price_snapshot_changed')
  assert.equal(request.id,'market')
  assert.equal(request.evidence.length,10)
  assert.equal(request.trading_approved,false)
  const prior={market:'Market report [E1]',social:'Unknown',news:'Unavailable',fundamentals:'Unavailable'}
  const bull=unpack(await send(env,call(role,{priceId:packet.price.priceId,symbol:'NVDA',role:'bull',prior})))
  assert.deepEqual(bull.evidence.map(row=>row.ref),['E1'])
  assert.equal(bull.gate,'Wait')
})
test('invalid dependencies or missing history return controlled errors',async t=>{
  const env=studyEnv(t)
  t.mock.method(Date,'now',()=>Date.parse('2026-12-24T16:00Z'))
  const packet=unpack(await send(env,call(inputs,{symbol:'NVDA'})))
  assert.equal(unpack(await send(env,call(role,{priceId:packet.price.priceId,symbol:'NVDA',role:'bull'})),true).error,'upstream_reports_required')
  assert.equal(unpack(await send(env,call(inputs,{symbol:'MSFT'})),true).error,'insufficient_history')
})
test('scheduled collection takes actual runtime clock, no caller overrides, one write with readback',async t=>{
  const env=studyEnv(t)
  t.mock.method(Date,'now',()=>Date.parse('2026-12-25T01:40:00.000Z'))
  let calls=0
  t.mock.method(globalThis,'fetch',async()=>{
    calls++
    const bar={o:10,c:11,h:11.1,l:9,v:8,t:'2026-12-24T05:00:00Z'}
    return Response.json({bars:Object.fromEntries(SYMBOLS.map(sym=>[sym,[bar]]))})
  })
  const run=unpack(await send(env,call(collect)))
  const progressReport=unpack(await send(env,call(progress)))
  assert.equal(progressReport.mode,'daily')
  assert.deepEqual(run.jobs.map(j=>[j.phase,j.received]),[['late',50]])
  const packet=unpack(await send(env,call(inputs,{symbol:'NVDA'})))
  assert.equal(packet.day,'2026-12-24')
  unpack(await send(env,call(collect)))
  assert.equal(calls,1)
})

test('a denied scheduled response returns an error, with no upstream error body',async t=>{
  const env=studyEnv(t)
  t.mock.method(Date,'now',()=>Date.parse('2026-12-25T01:40:00.000Z'))
  t.mock.method(globalThis,'fetch',async()=>new Response(secret,{status:403}))
  const response=unpack(await send(env,call(collect)),true)
  assert.equal(response.error,'access_denied')
  assert.equal(response.study,undefined)
  assert.equal(response.jobs[0].status,'failed')
})

test('daily collection ignores early and next-morning trial slots',async t=>{
  const env=studyEnv(t)
  let now
  t.mock.method(Date,'now',()=>now)
  t.mock.method(globalThis,'fetch',()=>assert.fail('unexpected fetch'))
  for(const stamp of ['2026-12-24T18:40Z','2026-12-28T14:40Z','2026-12-28T21:40Z']){
    now=Date.parse(stamp)
    assert.deepEqual(unpack(await send(env,call(collect))).jobs,[])
  }
})
