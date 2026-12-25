// Private one-provider forward study. No client dates, backfills or orders.
// Never pass RPC arguments or a request body into the test seams in tick().
import { SYMBOLS } from './adapter.mjs'
import { fetchDaily } from './history.mjs'

export const DAYS = Object.freeze([
  '2026-12-24','2026-12-28','2026-12-29','2026-12-30','2026-12-31',
  '2027-01-04','2027-01-05','2027-01-06','2027-01-07','2027-01-08',
])
const PHASES = ['early','late','next']
const prices = ['open','high','low','close','volume']
const retryable = new Set(['transport_unavailable','rate_limited','timeout','missing_symbols'])
const reasons = new Set([...retryable, 'missing_credentials','access_denied','invalid_response',
  'invalid_pagination','duplicate_bar','too_early','http_error','provider_error','window_expired'])
const iso = n => new Date(n).toISOString()
const MIN = 60_000, DAY = 1440 * MIN
// NYSE published US equities calendar. Stop at the last verified year.
// https://www.nyse.com/trade/hours-calendars
const closed = new Set([
  '2026-12-25','2027-01-01','2027-01-18','2027-02-15','2027-03-26','2027-05-31',
  '2027-06-18','2027-07-05','2027-09-06','2027-11-25','2027-12-24',
])
const short = new Set(['2026-12-24','2027-11-26'])
const last = '2027-12-31'
const ny = new Intl.DateTimeFormat('en-CA', {timeZone:'America/New_York',
  year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', hourCycle:'h23'})
function local(ms) {
  const parts = Object.fromEntries(ny.formatToParts(ms).map(p => [p.type,p.value]))
  return {day:parts.year+'-'+parts.month+'-'+parts.day, hour:Number(parts.hour)}
}
function trading(day) {
  const n = Date.parse(day)
  return day >= DAYS[0] && day <= last && Number.isFinite(n) && iso(n).slice(0,10) === day &&
    !closed.has(day) && ![0,6].includes(new Date(n).getUTCDay())
}
function adjacent(day, step) {
  let n = Date.parse(day)
  for (let k = 0; k < 10; k++) {
    n += step * DAY
    const date = iso(n).slice(0,10)
    if (trading(date)) return date
  }
  return null
}
function windowOf(day, phase) {
  if (!trading(day) || !PHASES.includes(phase)) return null
  const date = phase === 'next' ? adjacent(day, 1) : day
  if (!date) return null
  // US DST transitions are on non-trading Sundays. Resolve the session's
  // own offset (in particular, the follow-up may have a different offset).
  const noon = Date.parse(date)+DAY/2
  const midnight = noon-local(noon).hour*60*MIN
  const late = midnight+(20*60+15)*MIN
  const early = midnight+((short.has(date) ? 13 : 16)*60+30)*MIN
  return {day, phase, start:phase==='early'?early:phase==='late'?late:midnight,
    end:phase==='early'?late:midnight+DAY}
}
function active(now) {
  const {day} = local(now)
  if (!trading(day)) return []
  const prev = adjacent(day,-1)
  return [windowOf(day,'early'),windowOf(day,'late'),prev && windowOf(prev,'next')]
    .filter(w => w && w.start <= now && now < w.end)
}

const CLAIM = `INSERT INTO ta_samples (slot,day,phase,state,attempt,expires,token)
  VALUES(?,?,?,'running',1,?,?)
  ON CONFLICT(slot) DO UPDATE SET state='running',attempt=attempt+1,
    expires=excluded.expires,token=excluded.token
  WHERE attempt < 3 AND state IN ('running','retry') AND expires <= ?
  RETURNING attempt`
const SAVE = `UPDATE ta_samples SET state=?,expires=?,captured=?,
  payload=json_insert(COALESCE(payload,'[]'),'$[#]',json(?))
  WHERE slot=? AND state='running' AND token=? AND attempt=?
  RETURNING state`
function barFor(day,b) {
  if (b?.day !== day || prices.some(key => !Number.isFinite(b[key]) || b[key] <= 0) ||
      b.low > Math.min(b.open,b.close) || b.high < Math.max(b.open,b.close)) {
    throw new Error('invalid bar')
  }
  const {open,high,low,close,volume} = b
  return {day,open,high,low,close,volume}
}
function project(day, result) {
  if (result.error) return {bars:{},error:reasons.has(result.error)?result.error:'provider_error'}
  if (!Number.isInteger(result.requests) || result.requests < 1 || !result.series ||
      typeof result.series !== 'object' || Array.isArray(result.series) ||
      Object.keys(result.series).some(s=>!SYMBOLS.includes(s))) throw new Error('invalid series')
  const bars = {}
  for (const symbol of SYMBOLS) {
    const rows = result.series[symbol] ?? []
    if (!Array.isArray(rows) || rows.length > 1) throw new Error('duplicate bar')
    if (rows.length) bars[symbol] = barFor(day, rows[0])
  }
  return {bars, error:Object.keys(bars).length===SYMBOLS.length ? null : 'missing_symbols'}
}

async function capture(env, window, clock, get) {
  const {day,phase,start,end} = window
  const now = clock()
  const idle = {day,phase,status:'not_due',requests:0}
  if (!(start <= now && now < end)) return idle
  const slot = day+'/'+phase
  const token = crypto.randomUUID()
  const expires = Math.min(now + 120_000, end)
  const lease = await env.DB.prepare(CLAIM).bind(slot,day,phase,expires,token,now).first()
  if (!lease) return idle
  const {attempt} = lease
  let received = 0, requests = 0, extra = 0
  let result
  try {
    result = await get({APCA_API_KEY_ID:env.APCA_API_KEY_ID, APCA_API_SECRET_KEY:env.APCA_API_SECRET_KEY},
      SYMBOLS,day,day)
  } catch { result = {error:'transport_unavailable'} }
  const finished = clock()
  if (Number.isSafeInteger(result?.requests) && result.requests > 0) requests = result.requests
  if (Number.isSafeInteger(result?.retryAfterMs) && result.retryAfterMs > 0) extra = result.retryAfterMs
  let snapshot
  if (!(now <= finished && finished < expires)) snapshot = {bars:{},error:'window_expired'}
  else {
    try { snapshot = project(day, result) }
    catch { snapshot = {bars:{}, error:'invalid_response'} }
  }
  const {error,bars} = snapshot
  received = Object.keys(bars).length
  const due = finished+Math.max(extra,MIN * (2 ** (attempt-1)))
  const retry = retryable.has(error) && attempt < 3 && due < end
  const state = retry ? 'retry' : error ? 'failed' : 'done'
  const captured = iso(finished)
  const body = {attempt,started:iso(now),captured,requests,error,bars}
  const saved = await env.DB.prepare(SAVE).bind(state,retry?due:0,captured,JSON.stringify(body),
    slot,token,attempt).first()
  if (!saved) return {day,phase,status:'superseded',attempt,requests}
  return {day,phase,status:state,attempt,received,requests,error,captured,retryAt:retry?iso(due):null}
}

export async function tick(env, {clock=Date.now, get=fetchDaily, dailyOnly=false}={}) {
  const now = clock()
  const {day} = local(now)
  const jobs = []
  const response = { day, jobs, requests:0, trading_approved:false }
  if (!env?.DB) return {...response,status:'storage_unavailable'}
  if (day > last) return {...response,status:'calendar_unavailable'}
  for (const w of active(now)) {
    if (dailyOnly && w.phase!=='late') continue
    try {
      const job = await capture(env,w,clock,get)
      response.requests += job.requests
      jobs.push(job)
    } catch {
      jobs.push({day:w.day,phase:w.phase,status:'storage_unavailable'})
    }
  }
  return {...response,status:jobs.length?'checked':'outside_window'}
}

// Both dashboard and agent access revalidate session boundaries. Never count
// a backfilled bar, a caller-supplied date, or a response outside its lease.
function validTime(day,phase,started,captured) {
  const w = windowOf(day,phase)
  const a = Date.parse(started), b = Date.parse(captured)
  return w && w.start<=a && a<=b && b<Math.min(a+120_000,w.end)
}

export async function stability(env,{clock=Date.now}={}) {
  const now = clock()
  const {results} = await env.DB.prepare(
    'SELECT day,phase,state,attempt,expires,payload FROM ta_samples WHERE day BETWEEN ? AND ?')
    .bind(DAYS[0],DAYS.at(-1)).all()
  const days = DAYS.map(day=>{
    // All ten sessions (including next-morning deadlines) are in winter IST.
    const deadline = Date.parse(day+'T05:00:00+02:00')+DAY
    const latest = new Map(), timely = new Set(), revised = new Set()
    const issues = [], missingWindows = []
    const item = {day,early:null,late:null,next:null}
    for (const phase of PHASES) {
      const row = results.find(r=>r.day===day && r.phase===phase)
      const seen = new Set()
      const history = JSON.parse(row?.payload ?? '[]')
      const w = windowOf(day,phase)
      if (!history.length && now>=w.end) missingWindows.push(phase)
      if (row?.state==='running' && now>=row.expires) issues.push({phase,error:'lease_expired'})
      for (const {started,captured,requests,error,bars} of history) {
        if (error && reasons.has(error)) issues.push({phase,error,captured})
        if (Date.parse(captured)>now || !validTime(day,phase,started,captured) ||
            !(requests>0) || (error && error!=='missing_symbols')) continue
        for (const [s,bar] of Object.entries(bars)) {
          if (!SYMBOLS.includes(s)) continue
          const checked = barFor(day,bar)
          const prev = latest.get(s)
          if (prev && prices.some(p=>prev[p]!==checked[p])) revised.add(s)
          latest.set(s,checked)
          seen.add(s)
          if (Date.parse(captured)<=deadline) timely.add(s)
        }
      }
      if (history.length) item[phase] = seen.size
    }
    return {...item,observed:latest.size,onTime:timely.size,corrected:revised.size,
      deadline:iso(deadline),deadlineElapsed:now>deadline,closed:now>=windowOf(day,'next').end,issues,missingWindows,
      missingSymbols:now>deadline?SYMBOLS.filter(s=>!latest.has(s)):[],
      notTimely:now>deadline?SYMBOLS.filter(s=>!timely.has(s)):[]}
  })
  const sum = key=>days.reduce((n,d)=>n+d[key],0)
  const complete=days.every(d=>d.closed)
  const target=495
  return {days,observed:sum('observed'),onTime:sum('onTime'),corrected:sum('corrected'),
    total:DAYS.length*SYMBOLS.length,target,source:'alpaca',independentConfirmation:false,
    complete,metTarget:complete?sum('onTime')>=target:null,trading_approved:false}
}

// Extract just one ticker per stored sample in SQLite. This keeps readback
// bounded as the rolling daily series extends beyond the fixed study.
export async function recent(env,symbol,{clock=Date.now}={}) {
  if (!SYMBOLS.includes(symbol)) throw new Error('unknown symbol')
  const now=clock()
  const {results}=await env.DB.prepare(`SELECT s.day,s.phase,
    json_extract(a.value,'$.started') AS started,json_extract(a.value,'$.captured') AS captured,
    json_extract(a.value,?) AS bar
    FROM ta_samples s,json_each(s.payload) a
    WHERE s.day>=? AND s.day<=? AND json_extract(a.value,'$.requests')>0
      AND COALESCE(json_extract(a.value,'$.error'),'') IN ('','missing_symbols')
    ORDER BY s.day DESC,captured DESC LIMIT 4500`)
    .bind('$.bars.'+symbol,DAYS[0],local(now).day).all()
  const selected = new Map()
  for (const {day,phase,started,captured,bar} of results) {
    if (!bar || selected.has(day) || Date.parse(captured)>now || !validTime(day,phase,started,captured)) continue
    selected.set(day,barFor(day,JSON.parse(bar)))
  }
  return [...selected.values()].slice(0,500).reverse()
}

// Shared pure session checks. No collector, clock or scheduler changes.
export { validTime, windowOf, barFor }
