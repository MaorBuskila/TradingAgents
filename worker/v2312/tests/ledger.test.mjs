import {readFileSync} from 'node:fs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { panel } from '../lib/alpaca/ledger.mjs'
import { SYMBOLS } from '../lib/alpaca/adapter.mjs'

const schema = readFileSync(new URL('../drizzle/0000_brief_la_nuit.sql',import.meta.url),'utf8')
const envVars = { APCA_API_KEY_ID:'fake-id-for-test-only', APCA_API_SECRET_KEY:'test-only-fake-secret' }
const day = '2026-12-23'
const asOf = '2026-12-24T15:01:00.000Z'
const success = { status:'ok', reason:null, day, asOf, requests:1,
  rows:SYMBOLS.map(symbol=>({symbol,open:13,high:14,low:12,close:13.5,volume:152.25})) }
const failure = { status:'blocked', reason:'access_denied', day, asOf, requests:1,rows:[] }
const partial = { ...success, status:'partial', reason:'missing_symbols', rows:success.rows.slice(0,32) }

function fixture(t) {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  db.exec(schema)
  const DB = { prepare(sql) {
    const statement = db.prepare(sql)
    return { bind(...args) { return { async first(){return statement.get(...args) ?? null} } },
      async first() {return statement.get() ?? null} }
  } }
  return { env:{ ...envVars,DB }, db, expire:()=>db.exec('UPDATE alpaca_check SET blocked_until=0') }
}

test('GET and POST without both credentials do not execute any probe or create rows',async t=>{
  const {env,db}=fixture(t)
  let calls=0
  const check=async()=>{calls++;return success}
  const view=await panel(env,false,check)
  assert.equal(view.storageReady,true)
  assert.equal(view.last,null)
  assert.equal(view.symbols.length,50)
  for(const key in envVars) for(const value of [null, undefined, ' ', 'value\n']) {
    const p=await panel({...env,[key]:value},true,check)
    assert.equal(p.error,'missing_credentials')
  }
  assert.equal(calls,0)
  assert.equal(db.prepare('SELECT count(*) AS n FROM alpaca_check').get().n,0)
})

test('atomic claim prevents concurrent requests and rapid reruns',async t=>{
  const {env,db}=fixture(t)
  let resolve
  const gate=new Promise(done=>{resolve=done})
  let calls=0
  const check=async e=>{calls++;await gate;assert.deepEqual(e,envVars);return success}
  const running=panel(env,true,check)
  const rival=await panel(env,true,check)
  assert.equal(rival.error,'check_in_progress')
  resolve()
  assert.deepEqual((await running).success,success)
  assert.equal((await panel(env,true,check)).error,'cooldown')
  assert.equal(calls,1)
  assert.equal(db.prepare('SELECT count(*) AS n FROM alpaca_check').get().n,1)
  assert.deepEqual((await panel(env)).last,success)
})

test('a failure or zero bars retains the latest usable partial, bounded to one row',async t=>{
  const {env,db,expire}=fixture(t)
  for (const m of [success,partial,failure,{...partial,rows:[]}]) {
    expire()
    const saved=await panel(env,true,async()=>m)
    assert.deepEqual(saved.last,m)
    assert.deepEqual(saved.success,m===success?success:partial)
    assert.deepEqual(await panel(env),saved)
  }
  assert.equal(db.prepare('SELECT count(*) AS n FROM alpaca_check').get().n,1)
})

test('a superseded attempt cannot overwrite the winner',async t=>{
  const {env,expire}=fixture(t)
  let resolve,begun
  const gate=new Promise(done=>{resolve=done})
  const started=new Promise(done=>{begun=done})
  const first=panel(env,true,async()=>{begun();await gate;return failure})
  await started
  expire()
  assert.deepEqual((await panel(env,true,async()=>partial)).success,partial)
  resolve()
  assert.equal((await first).error,'stale_check')
  assert.deepEqual((await panel(env)).last,partial)
})

test('unexpected upstream data, fields or exceptions never leak',async t=>{
  const {env,db,expire}=fixture(t)
  const marker=env.APCA_API_SECRET_KEY
  const injected={...success,details:marker,rows:success.rows.map(r=>({...r,extra:marker}))}
  const malformed=[
    {...failure,reason:marker},{...failure,asOf:marker},{...success,day:'2026-12-24'},
    {...success,rows:[success.rows[0]]},{...success,rows:Array(50).fill(success.rows[0])},
    {...partial,rows:[{...success.rows[0],low:99}]},{...partial,rows:[{...success.rows[0],symbol:marker}]},
    {...partial,rows:[{ ...success.rows[0],volume:Infinity }]}, {...success, requests:20}
  ]
  for (const fn of [async()=>injected,async()=>{throw Error(marker)},...malformed.map(m=>async()=>m)]){
    expire()
    const state=await panel(env,true,fn)
    assert.ok(state.last)
    assert.deepEqual(state.success,success)
    assert.ok(['ok','error'].includes(state.last.status))
    const combined=JSON.stringify([state,db.prepare('SELECT * FROM alpaca_check').get()])
    for(const needle of Object.values(envVars))assert.ok(!combined.includes(needle))
  }
})

test('storage required, no request on missing schema, no error details on failed writes',async t=>{
  const {db,env}=fixture(t)
  let calls=0
  const check=async()=>{calls++;return success}
  for(const dbBinding of [null,{prepare(){throw Error(env.APCA_API_SECRET_KEY)}}]){
    const result=await panel({...env,DB:dbBinding},true,check)
    assert.equal(result.error,'storage_unavailable')
    assert.ok(!JSON.stringify(result).includes(env.APCA_API_SECRET_KEY))
  }
  assert.equal(calls,0)
  db.exec("CREATE TRIGGER retry_fail BEFORE UPDATE ON alpaca_check BEGIN SELECT RAISE(ABORT,'private'); END")
  const result=await panel(env,true,check)
  assert.equal(result.error,'storage_unavailable')
  assert.equal(result.last,null)
  assert.equal(calls,1)
  assert.equal((await panel(env)).last,null)
})

test('malformed persisted values are never rendered as an authentic result',async t=>{
  const {db,env}=fixture(t)
  await panel(env,true,async()=>success)
  db.exec("UPDATE alpaca_check SET latest='broken'")
  const view=await panel(env)
  assert.equal(view.storageReady,false)
  assert.equal(view.last,null)
  assert.equal(view.error,'storage_unavailable')
})

test('actual adapter accepts fifty synthetic daily records and survives readback',async t=>{
  const { probe }=await import('../lib/alpaca/adapter.mjs')
  const {env}=fixture(t)
  let calls=0
  const fetchImpl=async()=>{calls++;return Response.json({
    bars:Object.fromEntries(SYMBOLS.map(symbol=>[symbol,[{
      o:14,l:11,c:13.5,h:15,v:159.2,t:'2026-12-23T05:00:00Z',
    }]])),next_page_token:null,
  })}
  const result=await panel(env,true,credentials=>probe(credentials,{
    nowMs:Date.parse(asOf),fetchImpl,
  }))
  assert.equal(result.last.status,'ok')
  assert.equal(result.success.rows.length,50)
  assert.equal(calls,1)
  assert.deepEqual((await panel(env)).last,result.last)
})
