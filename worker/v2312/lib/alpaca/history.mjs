// Server-only daily data for the fixed v23.12 universe. The initial snapshot
// ends before the prospective study and never counts as timely delivery.
import { SYMBOLS } from './adapter.mjs'

const FIRST = '2024-10-01'
const LAST = '2026-12-23'
const N = 500
const MAX_PAGE = 3 * 1024 * 1024
const MAX_PAGES = 8
const validKey = s => typeof s === 'string' && /^[!-~]{1,512}$/.test(s)
const record = x => x && typeof x === 'object' && !Array.isArray(x)
const halfDays = new Set([
  '2024-07-03','2024-11-29','2024-12-24','2025-07-03','2025-11-28',
  '2025-12-24','2026-11-27','2026-12-24','2027-11-26',
])

// All supported regular sessions lie on weekdays, entirely on one side of
// each Sunday clock transition. Avoid machine-local time and browser locale.
const summer = {
  2024:['2024-03-11','2024-11-03'], 2025:['2025-03-10','2025-11-02'],
  2026:['2026-03-09','2026-11-01'], 2027:['2027-03-15','2027-11-07'],
}
const validDay = d => typeof d === 'string' && /^202[4-7]-\d\d-\d\d$/.test(d) &&
  Number.isFinite(Date.parse(d)) && new Date(d).toISOString().slice(0,10) === d
function utcHour(d) {
  const [start, end] = summer[d.slice(0,4)]
  return d >= start && d <= end ? 4 : 5
}
const midnight = d => Date.parse(d) + utcHour(d)*3600000
function requireValid(condition) {
  if (!condition) throw new TypeError('invalid_response')
}
// JSON.parse alone silently selects the last occurrence of a duplicate key.
// Scan tokens only after the built-in parser has validated the JSON grammar.
function uniqueJson(text) {
  const parsed = JSON.parse(text);
  const keys = [];
  const tokens = /[{}]|"(?:[^"\\]|\\.)*"\s*:?/g;
  for (const [token] of text.matchAll(tokens)) {
    if (token === '{') keys.push(new Set());
    else if (token === '}') keys.pop();
    else if (token.endsWith(':')) {
      const key = JSON.parse(token.slice(0, -1));
      const group = keys[keys.length - 1];
      requireValid(!group.has(key));
      group.add(key);
    }
  }
  return parsed;
}

async function limitedJson(response) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let text = '', bytes = 0;
  try {
    requireValid(Number(response.headers.get('Content-Length')) <= MAX_PAGE);
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      requireValid(bytes <= MAX_PAGE);
      text += decoder.decode(value, { stream: true });
    }
    return uniqueJson(text + decoder.decode());
  } finally {
    await reader.cancel().catch(() => {});
  }
}


function retryDelay(header, now) {
  if (!header) return 0
  const delay = /^\d+$/.test(header) ? Number(header)*1000 : Date.parse(header)-now
  return Number.isNaN(delay) ? 0 : Math.min(86_400_000,Math.max(0,delay))
}

async function page(fetchImpl, url, headers, now) {
  const controller = new AbortController()
  const offline = { failure: 'transport_unavailable' }
  let timer
  const timeout = new Promise(resolve => {
    timer = setTimeout(() => {
      controller.abort()
      resolve(offline)
    }, 18000)
  })
  const work = async () => {
    const res = await fetchImpl(url.href, {
      method: 'GET', redirect: 'manual', cache: 'no-store', headers, signal: controller.signal,
    })
    if (res.status !== 200 || res.redirected) {
      // Neither error bodies nor locations may be logged or returned.
      res.body?.cancel().catch(() => {})
      if (res.status === 401 || res.status === 403) return { failure: 'access_denied' }
      if (res.status === 429 || res.status === 408 || res.status >= 500) {
        return { failure:res.status === 429 ? 'rate_limited' : 'transport_unavailable',
          retryAfterMs:retryDelay(res.headers.get('Retry-After'),now) }
      }
      return { failure: 'http_error' }
    }
    try {
      return { data: await limitedJson(res) }
    } catch {
      return controller.signal.aborted ? offline : { failure: 'invalid_response' }
    }
  }
  try {
    return await Promise.race([work(), timeout])
  } catch {
    return offline
  } finally {
    clearTimeout(timer)
  }
}

function verified(bar, fromDay, toDay) {
  const {day, open, high, low, close, volume} = bar
  requireValid(validDay(day) && day >= fromDay && day <= toDay)
  const weekday = new Date(day).getUTCDay()
  requireValid(weekday > 0 && weekday < 6)
  requireValid([open, high, low, close, volume].every(v => Number.isFinite(v) && v > 0))
  requireValid(low <= Math.min(open,close) && high >= Math.max(open,close))
  return {day,open,high,low,close,volume}
}

function normalize(row, fromDay, toDay) {
  const {t,o:open,h:high,l:low,c:close,v:volume} = row
  requireValid(typeof t === 'string' &&
    /^202[4-7]-\d\d-\d\dT(?:0[45]:00:00(?:\.0+)?(?:Z|[+]00:00)|00:00:00(?:\.0+)?-0[45]:00)$/.test(t))
  const day = t.slice(0,10)
  requireValid(Date.parse(t) === midnight(day))
  return verified({day,open,high,low,close,volume},fromDay,toDay)
}

export function fetchDaily(env, symbols, fromDay, toDay, options = {}) {
  return requestBars(env,symbols,fromDay,toDay,options,SYMBOLS)
}
// Benchmarks have a separate, fixed allowlist. They never enter the stock scan.
export function fetchBenchmarks(env,fromDay,toDay,options={}) {
  const proxies=['SPY','QQQ']
  return requestBars(env,proxies,fromDay,toDay,options,proxies)
}
async function requestBars(env,symbols,fromDay,toDay,options,allowed) {
  let requests = 0
  const fail = error => ({series:{}, requests, error})
  if (!Array.isArray(symbols) || !symbols.length || symbols.length > SYMBOLS.length ||
      !symbols.every(s => allowed.includes(s)) || new Set(symbols).size !== symbols.length ||
      !validDay(fromDay) || !validDay(toDay) || fromDay > toDay) return fail('invalid_request')
  const id = env?.APCA_API_KEY_ID, secret = env?.APCA_API_SECRET_KEY
  if (!validKey(id) || !validKey(secret)) return fail('missing_credentials')
  const now = options.nowMs ?? Date.now()
  const close = midnight(toDay) + (halfDays.has(toDay) ? 13 : 16)*3600000
  if (!Number.isSafeInteger(now) || now < close + 15*60000) return fail('too_early')

  const url = new URL('https://data.alpaca.markets/v2/stocks/bars')
  url.search = new URLSearchParams({
    symbols:symbols.join(','), timeframe:'1Day', adjustment:'raw', feed:'sip', asof:'-',
    start:new Date(midnight(fromDay)).toISOString(), end:new Date(close).toISOString(),
    limit:'10000', sort:'asc',
  }).toString()
  const headers = {'APCA-API-KEY-ID':id, 'APCA-API-SECRET-KEY':secret}
  const received = new Map(symbols.map(s => [s,new Map()]))
  const tokens = new Set()
  for (;;) {
    requests++
    const {data, failure, retryAfterMs} = await page(options.fetchImpl ?? fetch, url, headers, now)
    if (failure) return retryAfterMs ? {...fail(failure),retryAfterMs} : fail(failure)
    try {
      requireValid(record(data) && !data.error && !data.next_url && record(data.bars))
      let count = 0
      for (const [symbol, rows] of Object.entries(data.bars)) {
        const target = received.get(symbol)
        requireValid(target && Array.isArray(rows))
        count += rows.length
        requireValid(count <= 10000)
        for (const raw of rows) {
          const bar = normalize(raw,fromDay,toDay)
          if (target.has(bar.day)) return fail('duplicate_bar')
          target.set(bar.day,bar)
        }
      }
      const token = data.next_page_token
      if (token == null) break
      if (requests >= MAX_PAGES || typeof token !== 'string' || !/^[!-~]{1,4096}$/.test(token) ||
          tokens.has(token) || token.includes(id) || token.includes(secret)) return fail('invalid_pagination')
      tokens.add(token)
      url.searchParams.set('page_token',token)
    } catch { return fail('invalid_response') }
  }
  const series = {}
  for (const [symbol, records] of received) {
    series[symbol] = [...records.values()].sort((a,b)=>a.day < b.day ? -1 : 1)
  }
  return {series,requests,error:null}
}

export function decode(json) {
  const list = JSON.parse(json)
  requireValid(Array.isArray(list) && list.length <= N)
  return list.map((r,i) => {
    const bar = verified(r,FIRST,LAST)
    requireValid(!i || list[i-1].day < bar.day)
    return bar
  })
}

export async function readHistory(env,symbol) {
  if (!SYMBOLS.includes(symbol)) throw new Error('invalid_symbol')
  try {
    const row = await env.DB.prepare('SELECT bars FROM ta_history WHERE symbol=?').bind(symbol).first()
    return row ? decode(row.bars) : []
  } catch { throw new Error('history_unavailable') }
}

export async function historyStatus(env) {
  try {
    const response = await env.DB.prepare(`SELECT symbol,json_array_length(bars) AS n,
      json_extract(bars,'$[0].day') AS start_day,
      json_extract(bars,'$[#-1].day') AS end_day FROM ta_history LIMIT 51`).all()
    const counts = Object.fromEntries(SYMBOLS.map(s => [s,0]))
    let first = null, last = null, complete = 0, total = 0
    requireValid(response.success !== false)
    for (const {symbol,n,start_day,end_day} of response.results) {
      requireValid(SYMBOLS.includes(symbol) && Number.isInteger(n) && n > 0 && n <= N &&
        validDay(start_day) && validDay(end_day) && start_day >= FIRST &&
        start_day <= end_day && end_day <= LAST)
      counts[symbol] = n
      total += n
      if (n === N) {
        complete++
        if (!first || start_day < first) first = start_day
        if (!last || end_day > last) last = end_day
      }
    }
    return {counts,complete,total,first,last}
  } catch { throw new Error('history_unavailable') }
}

async function batchRead(db, symbols) {
  const {results,success} = await db.prepare(
    'SELECT symbol,bars FROM ta_history WHERE symbol IN (?,?,?,?,?)').bind(...symbols).all()
  requireValid(success !== false)
  const saved = new Map(results.map(({symbol,bars}) => [symbol, decode(bars)]))
  return Object.fromEntries(symbols.map(s => [s,saved.get(s) ?? []]))
}

const INSERT = `INSERT INTO ta_history(symbol,bars,captured) VALUES(?,?,?)
  ON CONFLICT(symbol) DO UPDATE SET bars=excluded.bars,captured=excluded.captured
  WHERE json_array_length(ta_history.bars) < json_array_length(excluded.bars)`

export async function backfill(env,group,options={}) {
  if (!Number.isInteger(group) || group < 0 || group >= 10) throw new Error('invalid_group')
  const symbols = SYMBOLS.slice(group*5,group*5+5)
  let requests = 0
  const report = (stored,error) => {
    const counts = Object.fromEntries(symbols.map(s=>[s,stored[s]?.length ?? 0]))
    const missing = symbols.filter(s=>counts[s] < N)
    const total = Object.values(counts).reduce((a,b)=>a+b,0)
    return {group,counts,complete:symbols.length-missing.length,total,requests,missing,
      error:error ?? (missing.length ? 'short_history' : null)}
  }
  try {
    const db = env.DB
    const before = await batchRead(db,symbols)
    const need = symbols.filter(s=>before[s].length < N)
    if (!need.length) return report(before)
    const reply = await fetchDaily(env,need,FIRST,LAST,options)
    requests = reply.requests
    if (reply.error) return report(before,reply.error)
    const captured = new Date().toISOString()
    const updates = []
    for (const symbol of need) {
      const bars = reply.series[symbol].slice(-N)
      if (bars.length > before[symbol].length)
        updates.push(db.prepare(INSERT).bind(symbol,JSON.stringify(bars),captured))
    }
    if (updates.length) {
      const writes = await db.batch(updates)
      requireValid(writes.length === updates.length && writes.every(w=>w.success !== false))
    }
    const saved = await batchRead(db,symbols)
    for (const s of need) requireValid(saved[s].length >= Math.min(reply.series[s].length,N))
    return report(saved)
  } catch { return report({},'history_unavailable') }
}
