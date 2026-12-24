import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { SYMBOLS } from '../lib/alpaca/adapter.mjs'
import { DAYS, tick, stability, recent } from '../lib/alpaca/daily.mjs'
import { fetchDaily } from '../lib/alpaca/history.mjs'

const EARLY='2026-12-24T13:40:00-05:00'
const LATE='2026-12-24T20:40:00-05:00'
const NEXT='2026-12-28T09:40:00-05:00'
const END='2027-01-12T09:40:00-05:00'
const snapshot = time=>({clock:()=>Date.parse(time)})
const credentials={APCA_API_KEY_ID:'TEST-ONLY-ID',APCA_API_SECRET_KEY:'SYNTHETIC-TEST-SECRET'}
function fixture(t){
  const db = new DatabaseSync(':memory:')
  t.after(()=>db.close())
  db.exec(`CREATE TABLE ta_samples(slot TEXT PRIMARY KEY,day TEXT NOT NULL,phase TEXT NOT NULL,
    state TEXT NOT NULL,attempt INTEGER NOT NULL,expires INTEGER NOT NULL,token TEXT NOT NULL,
    captured TEXT,payload TEXT)`)
  const env = {...credentials, DB:{prepare(sql){
    const stmt=db.prepare(sql)
    return {bind(...args){return {async first(){return stmt.get(...args)},async all(){return {results:stmt.all(...args)}}}}}
  }}}
  const run=(time,get=success)=>tick(env,{...snapshot(time),get})
  const study=(time=END)=>stability(env,snapshot(time))
  const read=(symbol='NVDA',time=END)=>recent(env,symbol,snapshot(time))
  return {env,db,run,study,read}
}
const sample=(day,symbols=SYMBOLS,close=102)=>({
  requests:1,error:null,series:Object.fromEntries(symbols.map(s=>[s,[{
    day,open:101,low:99,high:109,close,volume:123.5,unused:credentials.APCA_API_SECRET_KEY
  }]]))
})
const success=async(_env,_symbols,day)=>sample(day)
const single=(r,phase='early')=>r.jobs.find(v=>v.phase===phase)

test('no calls before study, on a holiday, or before the first early close + 30 minutes',async t=>{
  const {run,db,study}=fixture(t)
  for(const date of ['2026-12-23T16:41:00-05:00','2026-12-24T13:29:59-05:00',
    '2026-12-25T20:40:00-05:00','2026-12-27T16:40:00-05:00','2027-01-01T16:40:00-05:00',
    '2027-03-26T17:00:00-04:00','2027-07-05T17:00:00-04:00']){
    assert.equal((await run(date)).status,'outside_window')
  }
  assert.equal((await run('2028-02-21T00:00:00Z')).status,'calendar_unavailable')
  assert.equal(db.prepare('SELECT count(*) n FROM ta_samples').get().n,0)
  const st=await study('2026-12-24T12:00:00-05:00')
  assert.deepEqual([st.observed,st.onTime,st.days[0].early,st.complete],[0,0,null,false])
})

test('DST-aware NY exchange clock and ordinary collection after the fixed trial',async t=>{
  const {run,study,read}=fixture(t)
  assert.equal(single(await run('2027-03-15T20:29:59Z')),undefined)
  assert.equal(single(await run('2027-03-15T20:30:00Z')).received,50)
  assert.equal(single(await run('2027-11-08T20:40:00Z')),undefined)
  assert.equal(single(await run('2027-11-08T21:40:00Z')).received,50)
  assert.equal(single(await run('2027-11-26T18:30:00Z')).received,50)
  assert.equal((await study('2027-12-01T00:00:00Z')).observed,0)
  assert.deepEqual((await read('NVDA','2027-12-01T00:00:00Z')).map(r=>r.day),
    ['2027-03-12','2027-03-15','2027-11-05','2027-11-08','2027-11-24','2027-11-26'])
})

test('all ten days, three snapshots each, count each symbol-day once',async t=>{
  const {run,study,read,db}=fixture(t)
  for(const d of DAYS){
    await run(d+'T09:40:00-05:00')
    await run(d+'T13:40:00-05:00')
    await run(d+'T16:40:00-05:00')
    await run(d+'T20:40:00-05:00')
  }
  const last=single(await run('2027-01-11T09:40:00-05:00'),'next')
  assert.equal(last.day,DAYS.at(-1))
  assert.equal(db.prepare('SELECT count(*) n FROM ta_samples').get().n,30)
  const st=await study()
  assert.deepEqual([st.observed,st.onTime,st.total,st.target,st.trading_approved,st.complete],[500,500,500,495,false,true])
  for(const d of st.days)assert.deepEqual([d.early,d.late,d.next,d.corrected,d.issues,d.missingWindows],[50,50,50,0,[],[]])
  for(const s of SYMBOLS)assert.deepEqual((await read(s)).map(v=>v.day),DAYS)
  assert.ok(!JSON.stringify(db.prepare('SELECT payload FROM ta_samples').all()).includes('SYNTHETIC-TEST-SECRET'))
})

test('a single late correction per ticker, preserving all actual observation windows',async t=>{
  const {run,read,study}=fixture(t)
  await run(EARLY)
  await run(LATE,async()=>{const a=sample(DAYS[0]);a.series.NVDA[0].close=103;return a})
  await run(NEXT,async()=>{const a=sample(DAYS[0]);a.series.NVDA[0].volume=1;return a})
  assert.equal((await study()).corrected,1)
  assert.equal((await read('NVDA',EARLY))[0].close,102)
  assert.equal((await read('NVDA',LATE))[0].close,103)
  assert.equal((await read())[0].volume,1)
  assert.equal((await read('NVDA','2026-12-24T12:00:00-05:00')).length,0)
  await assert.rejects(read('BAD'))
})

test('late observations crossing the Jerusalem 05:00 deadline and next session cannot backfill timely slots',async t=>{
  const {run,study}=fixture(t)
  await run('2026-12-24T22:00:01-05:00')
  await run(NEXT)
  const r=await study()
  assert.deepEqual([r.observed,r.onTime,r.days[0].early,r.days[0].late,r.days[0].next],[50,0,null,50,50])
  assert.equal(r.days[0].deadline,'2026-12-25T03:00:00.000Z')
  assert.deepEqual(r.days[0].missingWindows,['early'])
})

test('concurrent calls, cooldown and partial retries retain earlier bars',async t=>{
  const {run,read,study}=fixture(t)
  let calls=0
  const partial=async()=>{calls++;return sample(DAYS[0],['NVDA'])}
  const pair=await Promise.all([run(EARLY,partial),run(EARLY,partial)])
  assert.deepEqual(pair.map(v=>single(v).status).sort(),['not_due','retry'])
  assert.equal(calls,1)
  assert.equal(single(await run('2026-12-24T13:40:59-05:00')).status,'not_due')
  const two=single(await run('2026-12-24T13:41:00-05:00',async()=>sample(DAYS[0],SYMBOLS.slice(1))))
  assert.deepEqual([two.attempt,two.received,two.status],[2,49,'retry'])
  assert.equal((await read()).length,1)
  assert.equal((await study()).onTime,50)
  const three=single(await run('2026-12-24T13:43:00-05:00',partial))
  assert.deepEqual([three.status,three.attempt,three.retryAt],['failed',3,null])
  assert.equal(single(await run('2026-12-24T13:59:59-05:00')).status,'not_due')
  assert.equal((await study()).days[0].issues.length,3)
})

test('Retry-After, invalid data and denied provider access are bounded and isolated',async t=>{
  const {run,study,read}=fixture(t)
  const limited=async()=>({requests:1,error:'rate_limited',retryAfterMs:90000})
  assert.equal(single(await run(EARLY,limited)).retryAt,'2026-12-24T18:41:30.000Z')
  assert.equal(single(await run('2026-12-24T13:41:29-05:00')).status,'not_due')
  const denied=single(await run('2026-12-24T13:41:30-05:00',async()=>({error:'access_denied',requests:1})))
  assert.equal(denied.status,'failed')
  assert.equal(single(await run('2026-12-24T14:42:00-05:00')).status,'not_due')
  assert.equal(single(await run(LATE,async()=>sample('2026-12-23')),'late').error,'invalid_response')
  const next=single(await run(NEXT,async()=>({error:credentials.APCA_API_SECRET_KEY,requests:1})),'next')
  assert.equal(next.error,'provider_error')
  const st=await study()
  assert.equal(st.observed,0)
  assert.equal((await read()).length,0)
  assert.ok(!JSON.stringify(st).includes('SYNTHETIC-TEST-SECRET'))
})

test('expired response cannot override newer lease',async t=>{
  const {run,read,env}=fixture(t)
  let clock=Date.parse(EARLY)
  const slow=async()=>{
    clock+=121000
    const replacement=single(await run(new Date(clock).toISOString()))
    assert.equal(replacement.attempt,2)
    return sample(DAYS[0],SYMBOLS,107)
  }
  const delayed=single(await tick(env,{clock:()=>clock,get:slow}))
  assert.equal(delayed.status,'superseded')
  assert.equal((await read())[0].close,102)
})

test('response crossing a phase boundary is discarded, not assigned retroactively',async t=>{
  const {env,study}=fixture(t)
  let clock=Date.parse('2026-12-24T20:14:58-05:00')
  const get=async()=>{clock+=3000;return sample(DAYS[0])}
  const job=single(await tick(env,{clock:()=>clock,get}))
  assert.equal(job.error,'window_expired')
  assert.equal(job.received,0)
  assert.equal((await study()).observed,0)
})

test('missing credentials are logged without a provider request',async t=>{
  const {env,study}=fixture(t)
  delete env.APCA_API_SECRET_KEY
  const result=await tick(env,snapshot(EARLY))
  assert.equal(single(result).error,'missing_credentials')
  assert.equal(result.requests,0)
  assert.equal((await study()).observed,0)
})

test('real parser with synthetic SIP response for the first early close',async t=>{
  const {run,read}=fixture(t)
  const fetchImpl=async href=>{
    const u=new URL(href)
    assert.equal(u.searchParams.get('end'),'2026-12-24T18:00:00.000Z')
    assert.equal(u.searchParams.get('feed'),'sip')
    assert.equal(u.searchParams.get('symbols'),SYMBOLS.join(','))
    return Response.json({bars:Object.fromEntries(SYMBOLS.map(s=>[s,[
      {o:10,h:15,l:9,c:14,v:500,t:'2026-12-24T05:00:00Z'}
    ]]))})
  }
  const get=(env,syms,start,end)=>fetchDaily(env,syms,start,end,{fetchImpl,nowMs:Date.parse(EARLY)})
  const job=single(await run(EARLY,get))
  assert.deepEqual([job.status,job.received,job.requests],['done',50,1])
  assert.equal((await read())[0].close,14)
})

test('elapsed dates and actual coverage have independent outcomes',async t=>{
  const {run,study}=fixture(t)
  const open=await study(EARLY)
  assert.equal(open.metTarget,null)
  assert.deepEqual(open.days[0].notTimely,[])
  const empty=await study()
  assert.equal(empty.metTarget,false)
  assert.equal(empty.days[0].notTimely.length,50)
  for(const day of DAYS){
    await run(day+'T16:40:00-05:00',async(_env,_symbols,date)=>
      sample(date,date===DAYS[0] ? SYMBOLS.slice(5) : SYMBOLS))
  }
  const final=await study()
  assert.equal(final.onTime,495)
  assert.equal(final.metTarget,true)
  assert.deepEqual(final.days[0].notTimely,SYMBOLS.slice(0,5))
})
