import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { SYMBOLS, probe } from '../lib/alpaca/adapter.mjs'

const nowMs = Date.parse('2026-12-24T08:00:00.000Z')
const id = 'TEST-KEY-ID'
const secret = 'SIMULATED-SECRET'
const env = Object.freeze({ APCA_API_KEY_ID: id, APCA_API_SECRET_KEY: secret })
const bar = { t: '2026-12-23T05:00:00Z', o: 5, l: 4, h: 6, c: 4.97, v: 100, extras: secret }
const hits = (names = SYMBOLS) => Object.fromEntries(names.map(n => [n, [bar]]))
const body = (bars, next_page_token = null) => Response.json({ bars, next_page_token })
async function run(fetchImpl) {
  const response = await probe(env, { fetchImpl, nowMs })
  assert.deepEqual(Object.keys(response).sort(), ['asOf','day','reason','requests','rows','status'])
  assert.equal(response.asOf, '2026-12-24T08:00:00.000Z')
  assert.equal(response.day, '2026-12-23')
  assert.ok(!JSON.stringify(response).includes(id))
  assert.ok(!JSON.stringify(response).includes(secret))
  return response
}

test('symbol list is exactly the v23 source universe', () => {
  assert.deepEqual(SYMBOLS, JSON.parse(readFileSync(new URL('./v23_universe.json', import.meta.url))))
  assert.equal(new Set(SYMBOLS).size, 50)
})

test('one historical SIP request, no orders, exact request controls, output allowlist', async () => {
  const seen = []
  const out = await run((href, opts) => {
    seen.push({ url: new URL(href), opts })
    return body(hits(SYMBOLS.toReversed()))
  })
  assert.equal(seen.length, 1)
  const [{ url, opts }] = seen
  assert.equal(url.origin + url.pathname, 'https://data.alpaca.markets/v2/stocks/bars')
  assert.deepEqual(Object.fromEntries(url.searchParams), {
    symbols: SYMBOLS.join(','), timeframe:'1Day', feed:'sip', adjustment:'raw', asof:'-',
    start:'2026-12-23T00:00:00-05:00', end:'2026-12-23T21:00:00.000Z', limit:'10000', sort:'asc',
  })
  assert.equal(opts.method, 'GET')
  assert.equal(opts.redirect, 'manual')
  assert.equal(opts.cache, 'no-store')
  assert.deepEqual(opts.headers, {'APCA-API-KEY-ID':id, 'APCA-API-SECRET-KEY':secret})
  assert.ok(opts.signal instanceof AbortSignal)
  assert.equal(out.status, 'ok')
  assert.equal(out.requests, 1)
  assert.equal(out.reason, null)
  assert.deepEqual(out.rows, SYMBOLS.map(symbol => ({ symbol, open:5, high:6, low:4, close:4.97, volume:100 })))
})

test('missing or malformed credentials and incomplete day make zero calls', async () => {
  let calls = 0
  const fetchImpl = () => { calls++; return body(hits()) }
  for (const invalid of [null, {}, {APCA_API_KEY_ID:id}, {APCA_API_SECRET_KEY:secret}, {...env, APCA_API_SECRET_KEY:'x y'}]) {
    const result = await probe(invalid, { nowMs, fetchImpl })
    assert.equal(result.status,'blocked')
    assert.equal(result.reason,'missing_credentials')
    assert.equal(result.requests,0)
  }
  assert.equal((await probe(env,{nowMs:0,fetchImpl})).reason,'too_early')
  assert.equal(calls,0)
})

test('partial data does not fabricate symbols', async () => {
  const out = await run(() => body({...hits(SYMBOLS.slice(1)),NVDA:[]}))
  assert.equal(out.status, 'partial')
  assert.equal(out.reason, 'missing_symbols')
  assert.deepEqual(out.rows.map(row=>row.symbol), SYMBOLS.slice(1))
  const empty = await run(() => body({}))
  assert.equal(empty.status, 'partial')
  assert.equal(empty.rows.length, 0)
})

test('accept NY timestamp and UTC with zero subsecond component', async () => {
  const out = await run(() => body({NVDA:[{...bar,t:'2026-12-23T00:00:00-05:00'}],MSFT:[{...bar,t:'2026-12-23T05:00:00.000000000Z'}]}))
  assert.equal(out.rows.length, 2)
})

test('pagination retains fixed host, feed, symbol order and cursor encoding', async () => {
  const queries=[]
  const out = await run(href => {
    queries.push(new URL(href))
    return queries.length===1 ? body(hits(SYMBOLS.slice(1)), 'NEXT/+==') : body(hits(['NVDA']))
  })
  assert.equal(queries[1].origin, queries[0].origin)
  assert.equal(queries[1].searchParams.get('page_token'), 'NEXT/+==')
  assert.equal(out.status, 'ok')
  assert.equal(out.requests, 2)
  assert.deepEqual(out.rows.map(row=>row.symbol), SYMBOLS)
})

test('bound pagination and reject duplicate quotes or reflected credentials', async () => {
  let i=0
  for (const [fetchImpl, reason, requests] of [
    [()=>body(hits(['NVDA']),'page'),'duplicate_bar',2],
    [()=>body({NVDA:[bar,bar]}),'duplicate_bar',1],
    [()=>body({},'page'),'invalid_pagination',2],
    [()=>body({},String(++i)),'invalid_pagination',3],
    [()=>body({},secret),'invalid_pagination',1],
    [()=>body({},id),'invalid_pagination',1],
  ]) {
    const out = await run(fetchImpl)
    assert.equal(out.reason,reason)
    assert.equal(out.requests,requests)
    assert.deepEqual(out.rows,[])
  }
})

test('invalid OHLC, timestamp, volume and unknown ticker are rejected', async () => {
  for (const field of [{o:0},{o:'1'},{o:8},{h:3},{l:6},{v:0},{v:null},{v:-1},{c:9},{t:'2026-12-22T05:00:00Z'},{t:'2026-12-23T00:00:00Z'}]) {
    const out = await run(() => body({NVDA:[{...bar,...field}]}))
    assert.equal(out.status,'error')
    assert.equal(out.reason,'invalid_response')
    assert.deepEqual(out.rows,[])
  }
  assert.equal((await run(()=>body(hits(['OTHER'])))).reason, 'invalid_response')
})

test('bounded parser rejects duplicate fields, malformed or oversized pages', async () => {
  for (const content of ['{"bars":{"NVDA":[],"NVDA":[]}}','{"bars":', JSON.stringify({ bars:{}, note:'a'.repeat(280000) })]) {
    assert.equal((await run(()=>new Response(content))).reason,'invalid_response')
  }
})

for (const [code,reason] of [[301,'http_error'],[401,'access_denied'],[403,'access_denied'],[429,'rate_limited'],[503,'transport_unavailable']]) {
  test('HTTP '+code+' is sanitized without redirect or retry', async () => {
    const out = await run(()=>new Response(secret,{status:code,headers:{Location:'https://example.invalid'}}))
    assert.equal(out.reason,reason)
    assert.equal(out.requests,1)
    assert.deepEqual(out.rows,[])
  })
}

test('transport exceptions are sanitized', async () => {
  const out = await run(()=>{throw Error(secret)})
  assert.equal(out.reason,'transport_unavailable')
})

test('timeout ends a request even if transport ignores abort', async t => {
  t.mock.timers.enable({ apis:['setTimeout'] })
  let signal
  const pending = run((_,opts) => { signal=opts.signal; return new Promise(()=>{}) })
  t.mock.timers.tick(9100)
  const out = await pending
  assert.equal(signal.aborted,true)
  assert.equal(out.requests,1)
  assert.equal(out.reason,'transport_unavailable')
})
