import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { SYMBOLS } from '../lib/alpaca/adapter.mjs'
import { fetchDaily, backfill, readHistory, historyStatus } from '../lib/alpaca/history.mjs'

const day = '2026-12-23'
const nowMs = Date.parse('2026-12-24T20:00:00Z')
const vars = {APCA_API_KEY_ID:'test-id-only',APCA_API_SECRET_KEY:'test-secret-only'}
const asBar = t => ({o:32,h:33,l:30,c:31.1,v:902.9,t})
const bar = asBar('2026-12-23T05:00:00Z')
const ok = (bars,token=null) => Response.json({bars,next_page_token:token})
const single = fetchImpl => fetchDaily(vars,['NVDA'],day,day,{nowMs,fetchImpl})
function db(t) {
  const sql = new DatabaseSync(':memory:')
  sql.exec('CREATE TABLE ta_history(symbol TEXT PRIMARY KEY, bars TEXT NOT NULL, captured TEXT NOT NULL)')
  t.after(()=>sql.close())
  function statement(q,args=[]) {
    const compiled = sql.prepare(q)
    return {
      bind:(...values)=>statement(q,values),
      async all(){ return {success:true,results:compiled.all(...args)} },
      async first(){ return compiled.get(...args) ?? null },
      run(){ compiled.run(...args);return {success:true} },
    }
  }
  return {sql,env:{...vars,DB:{prepare:statement,batch:async batch=>batch.map(x=>x.run())}}}
}

// Independent reference via ICU. Weekday samples are synthetic.
const reference = new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',hour:'2-digit',hourCycle:'h23'})
const sample = []
for (let ts=Date.parse('2024-10-01T04:00Z');ts<Date.parse('2026-12-24');ts+=86400000) {
  const d = new Date(ts)
  if ([6,0].includes(d.getUTCDay())) continue
  sample.push(asBar(new Date(ts+(reference.format(d)==='00'?0:3600000)).toISOString()))
}
const dataset = (href,rows=sample)=>Object.fromEntries(
  new URL(href).searchParams.get('symbols').split(',').map(sym=>[sym,rows]))

test('full D1 replay stores exactly 25,000 latest daily candles, no repeats or extra network',async t=>{
  const {env,sql}=db(t)
  let calls=0
  const fetchImpl = async (href,config)=>{
    calls++
    const {origin,pathname,searchParams:q} = new URL(href)
    assert.equal(origin,'https://data.alpaca.markets')
    assert.equal(pathname,'/v2/stocks/bars')
    assert.equal(config.method,'GET')
    assert.equal(config.redirect,'manual')
    assert.equal(config.headers['APCA-API-KEY-ID'],vars.APCA_API_KEY_ID)
    assert.equal(config.headers['APCA-API-SECRET-KEY'],vars.APCA_API_SECRET_KEY)
    assert.equal(q.get('timeframe'),'1Day')
    assert.equal(q.get('feed'),'sip')
    assert.equal(q.get('adjustment'),'raw')
    assert.equal(q.get('asof'),'-')
    assert.equal(q.get('start'),'2024-10-01T04:00:00.000Z')
    assert.equal(q.get('end'),'2026-12-23T21:00:00.000Z')
    assert.ok(!href.includes(vars.APCA_API_SECRET_KEY))
    return ok(dataset(href))
  }
  for(const round of [1,2]) for(let group=0;group<10;group++) {
    const result=await backfill(env,group,{nowMs,fetchImpl})
    assert.equal(result.error,null)
    assert.equal(result.requests,round===1 ? 1:0)
    assert.equal(result.total,2500)
    assert.equal(result.complete,5)
    assert.deepEqual(result.missing,[])
    assert.deepEqual(Object.keys(result.counts),SYMBOLS.slice(group*5,group*5+5))
  }
  assert.equal(calls,10)
  const status = await historyStatus(env)
  assert.equal(status.complete,50)
  assert.equal(status.total,25000)
  assert.equal(status.first,sample.at(-500).t.slice(0,10))
  assert.equal(status.last,day)
  assert.deepEqual(Object.keys(status.counts),SYMBOLS)
  for(const symbol of SYMBOLS) {
    const bars=await readHistory(env,symbol)
    assert.equal(bars.length,500)
    assert.deepEqual(bars.map(b=>b.day),sample.slice(-500).map(b=>b.t.slice(0,10)))
    assert.deepEqual(bars.at(-1),{day,open:32,high:33,low:30,close:31.1,volume:902.9})
  }
  assert.ok(!JSON.stringify(sql.prepare('SELECT * FROM ta_history').all()).includes(vars.APCA_API_SECRET_KEY))
})

test('partial data is counted honestly, and a later retry requests only short tickers',async t=>{
  const {env}=db(t)
  const status=await historyStatus(env)
  assert.equal(status.complete,0)
  assert.equal(status.first,null)
  assert.deepEqual(await readHistory(env,'NVDA'),[])
  const partial=await backfill(env,0,{nowMs,fetchImpl:async href=>{
    const bars=dataset(href)
    delete bars.NVDA
    bars.AAPL=sample.slice(-499)
    return ok(bars)
  }})
  assert.deepEqual(partial.missing,['NVDA','AAPL'])
  assert.equal(partial.total,1999)
  assert.equal(partial.error,'short_history')
  const failed=await backfill(env,0,{nowMs,fetchImpl:async()=>ok({AAPL:[bar]})})
  assert.equal(failed.total,1999)
  const fixed=await backfill(env,0,{nowMs,fetchImpl:async href=>{
    assert.equal(new URL(href).searchParams.get('symbols'),'NVDA,AAPL')
    return ok(dataset(href))
  }})
  assert.equal(fixed.complete,5)
  assert.equal(fixed.error,null)
})

test('one single-date 50 ticker check supports NY half-days and rejects premature collection',async()=>{
  let calls=0
  const earlier = '2026-12-24'
  const collect=when=>fetchDaily(vars,SYMBOLS,earlier,earlier,{nowMs:Date.parse(when),fetchImpl:async href=>{
    calls++
    assert.equal(new URL(href).searchParams.get('end'),'2026-12-24T18:00:00.000Z')
    return ok(dataset(href,[asBar(earlier+'T00:00:00-05:00')]))
  }})
  assert.equal((await collect('2026-12-24T18:14:59Z')).error,'too_early')
  assert.equal(Object.keys((await collect('2026-12-24T18:30:00Z')).series).length,50)
  assert.equal(calls,1)
})

test('pagination handles out of order daily samples and DST, with bounds',async()=>{
  const summer = asBar('2026-06-05T04:00:00Z')
  const out=await fetchDaily(vars,['NVDA'],'2026-06-05',day,{nowMs,
    fetchImpl:async href=>new URL(href).searchParams.get('page_token')==='p2'?
      ok({NVDA:[summer]}):ok({NVDA:[bar]},'p2')})
  assert.equal(out.requests,2)
  assert.deepEqual(out.series.NVDA.map(b=>b.day),['2026-06-05',day])
  const loop=await single(async()=>ok({},'p2'))
  assert.equal(loop.error,'invalid_pagination')
  assert.equal(loop.requests,2)
  const infinite=await single(async()=>ok({},'p'+Math.random()))
  assert.equal(infinite.requests,8)
  assert.equal(infinite.error,'invalid_pagination')
  const duplicate = await single(async()=>ok({NVDA:[bar]},'p2'))
  assert.equal(duplicate.error,'duplicate_bar')
  assert.deepEqual(duplicate.series,{})
})

test('no request for missing keys, unknown symbol, malformed date or repeated symbols',async()=>{
  const blocked=async()=>assert.fail('must not call')
  for (const [v,s,f] of [[{},['NVDA'],day],[vars,['UNKNOWN'],day],[vars,['NVDA'],'2026-02-30'],[vars,['AAPL','AAPL'],day]]) {
    const r=await fetchDaily(v,s,f,day,{nowMs,fetchImpl:blocked})
    assert.equal(r.requests,0)
  }
})

test('errors and rate limits preserve no provider body, credential or redirect',async()=>{
  for(const [status,error] of [[301,'http_error'],[403,'access_denied'],[429,'rate_limited'],[503,'transport_unavailable']]) {
    const out=await single(async()=>new Response(vars.APCA_API_SECRET_KEY,{status,headers:{'Retry-After':'90'}}))
    assert.equal(out.error,error)
    if(status===429||status===503)assert.equal(out.retryAfterMs,90000)
    assert.ok(!JSON.stringify(out).includes(vars.APCA_API_SECRET_KEY))
  }
  const failure=await single(async()=>{throw new Error(vars.APCA_API_KEY_ID)})
  assert.equal(failure.error,'transport_unavailable')
  assert.ok(!JSON.stringify(failure).includes(vars.APCA_API_KEY_ID))
})

test('response must be regular daily bars for the expected universe and dates',async()=>{
  for(const raw of [{...bar,v:0},{...bar,h:26},{...bar,c:'33'},asBar(day+'T04:00:00Z'),
    asBar('2026-12-22T05:00:00Z')]) {
    assert.equal((await single(async()=>ok({NVDA:[raw]}))).error,'invalid_response')
  }
  assert.equal((await single(async()=>ok({AAPL:[bar]}))).error,'invalid_response')
  assert.equal((await single(async()=>new Response('{"bars":{},"bars":{}}'))).error,'invalid_response')
})

test('corrupt or unknown records never enter the validated reader',async t=>{
  const {env,sql}=db(t)
  await assert.rejects(readHistory(env,'BAD'),/invalid_symbol/)
  await assert.rejects(backfill(env,10),/invalid_group/)
  const invalid={day,open:5,close:5,high:10,low:3,volume:200}
  sql.prepare('INSERT INTO ta_history VALUES(?,?,?)').run('NVDA',JSON.stringify([invalid,invalid]),day)
  await assert.rejects(readHistory(env,'NVDA'),/history_unavailable/)
  assert.equal((await backfill(env,0)).error,'history_unavailable')
})
