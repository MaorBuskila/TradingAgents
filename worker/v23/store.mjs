// Dedicated development D1 ledger. No network access, account state, or trade route.
// Keep the frozen calendar and price basis aligned with scripts/v23_pipeline.py.
export const SYMBOLS = Object.freeze([
  'NVDA','AAPL','MSFT','AMZN','GOOGL','META','TSLA','AVGO','AMD','INTC',
  'QCOM','MU','AMAT','LRCX','ADI','TXN','CSCO','ORCL','CRM','IBM',
  'ADBE','NFLX','COST','WMT','HD','NKE','MCD','SBUX','KO','PEP',
  'PG','JNJ','PFE','MRK','ABBV','LLY','UNH','JPM','BAC','GS',
  'V','MA','XOM','CVX','CAT','GE','BA','DIS','CRH','CTSH',
])
export const DAYS = Object.freeze([
  '2026-12-24','2026-12-28','2026-12-29','2026-12-30','2026-12-31',
  '2027-01-04','2027-01-05','2027-01-06','2027-01-07','2027-01-08',
])
export const PHASES = Object.freeze(['early','late','next'])
const OHLC = ['open', 'high', 'low', 'close']
const DAY = 86400000
const MAX_ATTEMPTS = 3
const iso = ms => new Date(ms).toISOString()
const requireValid = (condition, reason) => { if (!condition) throw new Error(reason) }
const record = x => x !== null && typeof x === 'object' && !Array.isArray(x)

// Every frozen session and follow-up is in EST (UTC-5) and IST (UTC+2).
// Reject new dates until the market calendar and offsets have been reviewed.
const midnightNY = day => Date.parse(day + 'T00:00:00-05:00')
const byMorning = day => Date.parse(day + 'T05:00:00+02:00') + DAY

export function windowFor(day, phase) {
  const i = DAYS.indexOf(day)
  requireValid(i >= 0 && PHASES.includes(phase), 'outside pilot')
  const start = midnightNY(day)
  const late = start + (20 * 60 + 15) * 60000
  if (phase === 'early') return { start: start + ((i === 0 ? 13 : 16) * 60 + 30) * 60000, end: late }
  if (phase === 'late') return { start: late, end: start + DAY }
  const next = midnightNY(DAYS[i + 1] ?? '2027-01-11')
  return { start: next, end: next + DAY }
}

export async function claim(db, day, phase, nowMs) {
  const {start, end} = windowFor(day, phase)
  requireValid(Number.isSafeInteger(nowMs), 'invalid clock')
  if (nowMs < start || nowMs >= end) return null
  const expires = Math.min(nowMs + 120000, end)
  return db.prepare(`INSERT INTO ta_v239_jobs(day,phase,token,attempt,started,expires,state)
    VALUES(?,?,?,1,?,?,'running')
    ON CONFLICT(day,phase) DO UPDATE SET
      token=excluded.token,attempt=attempt+1,started=excluded.started,expires=excluded.expires,
      state='running',retry_at=NULL,snapshot_id=NULL
    WHERE attempt < ? AND ((state='retry' AND retry_at<=excluded.started)
                        OR (state='running' AND expires<=excluded.started))
    RETURNING day,phase,token,attempt,started,expires`)
    .bind(day,phase,crypto.randomUUID(),nowMs,expires,MAX_ATTEMPTS).first()
}

function retryAt(lease, now, retry, delay) {
  const {start, end} = windowFor(lease.day,lease.phase)
  requireValid(Number.isSafeInteger(now) && now >= lease.started && now < lease.expires &&
    lease.started >= start && lease.expires <= end, 'expired lease')
  requireValid(Number.isSafeInteger(delay) && delay >= 0 && typeof retry === 'boolean', 'invalid retry policy')
  const due = now + Math.max(delay, 60000 * 2 ** (lease.attempt - 1))
  return retry && lease.attempt < MAX_ATTEMPTS && due < end ? due : null
}

function finish(db, lease, retry, id, parent = undefined) {
  // The compare-and-set on the day version prevents an older, slower request
  // from advancing a newer chain. A stale owner cannot mutate the new job.
  const args = [retry === null ? (id ? 'done' : 'failed') : 'retry', retry, id,
    lease.day, lease.phase, lease.token, lease.started, lease.expires, lease.attempt]
  let guard = ''
  if (parent !== undefined) {
    guard = ' AND (SELECT id FROM ta_v239_snapshots WHERE day=? ORDER BY cutoff DESC LIMIT 1) IS ?'
    args.push(lease.day, parent)
  }
  return db.prepare(`UPDATE ta_v239_jobs SET state=?,retry_at=?,snapshot_id=?
    WHERE day=? AND phase=? AND token=? AND started=? AND expires=? AND attempt=?
    AND state='running' ${guard} RETURNING state`).bind(...args)
}

export async function failLease(db, lease, nowMs, {retry=true,retryAfterMs=0} = {}) {
  const retry_at = retryAt(lease,nowMs,retry,retryAfterMs)
  requireValid(await finish(db,lease,retry_at,null).first(), 'stale lease')
  return {retry_at}
}

const encoder = new TextEncoder()
async function digest(text) {
  const bytes = await crypto.subtle.digest('SHA-256', encoder.encode(text))
  return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2,'0')).join('')
}

function utc(s) {
  const rx = /^(\d{4}-\d\d-\d\d)T([01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,6})?(?:Z|[+-](?:0\d|1[0-4]):[0-5]\d)$/
  const match = typeof s === 'string' && rx.exec(s)
  requireValid(match && iso(Date.parse(match[1])).slice(0,10) === match[1], 'invalid timestamp')
  return Date.parse(s)
}

function cleanBar(b, source, lease, cutoff) {
  const day = lease.day
  const scope = source === 'alpaca' ? 'sip_daily' : 'massive_23h'
  requireValid(record(b) && SYMBOLS.includes(b.symbol) && b.source === source &&
    b.date === day && b.basis === 'raw' && b.currency === 'USD' && b.session === 'regular' &&
    (!('family' in b) || b.family === source) && b.volume_scope === scope, 'invalid bar metadata')
  const fetched = utc(b.fetched_at)
  const stamp = utc(b.timestamp)
  const midnight = midnightNY(day)
  requireValid(fetched >= lease.started && fetched <= cutoff && stamp <= fetched &&
    stamp >= midnight && stamp < midnight + DAY && (source !== 'alpaca' || stamp === midnight),
    'wrong observation time')
  requireValid([...OHLC,'volume'].every(k => Number.isFinite(b[k]) && b[k] > 0 && b[k] <= Number.MAX_SAFE_INTEGER) &&
    b.low <= Math.min(b.open, b.close) && Math.max(b.open, b.close) <= b.high, 'invalid price or volume')
  return {symbol:b.symbol, date:day, source, basis:'raw', session:'regular', currency:'USD',
    open:b.open, high:b.high, low:b.low, close:b.close, volume:b.volume, volume_scope:scope,
    timestamp:iso(stamp), fetched_at:iso(fetched)}
}

// Compare decimal strings to the inclusive $0.015 limit without binary rounding.
function different(a, b) {
  function parts(x) {
    const [digits, exponent = '0'] = x.toString().split('e')
    const [whole, fraction = ''] = digits.split('.')
    return [BigInt(whole + fraction), fraction.length - Number(exponent)]
  }
  const [left, l] = parts(a), [right, r] = parts(b)
  const scale = Math.max(l, r, 3)
  const scaled = (n,s) => n * 10n ** BigInt(scale - s)
  const gap = scaled(left,l) - scaled(right,r)
  return (gap < 0n ? -gap : gap) > scaled(15n,3)
}

const reasons = new Set(['','missing_credentials','authorization_required','access_denied','rate_limited',
  'missing_symbols','invalid_response','transport_unavailable','http_error','duplicate_bar',
  'invalid_pagination','too_early','provider_error','timeout','network_error','upstream_error'])

function collect(lease, cutoff, responses) {
  const sources = lease.phase === 'early' ? ['alpaca'] : ['alpaca','massive']
  requireValid(record(responses) && Object.keys(responses).length === sources.length &&
    sources.every(source => Object.hasOwn(responses,source)), 'invalid provider set')
  const attempts = {}, groups = Object.fromEntries(SYMBOLS.map(t => [t, []]))
  for (const provider of sources) {
    const result = responses[provider]
    requireValid(record(result), 'missing provider attempt')
    const {status, bars, requests, reason = ''} = result
    requireValid(result.provider === provider && result.day === lease.day &&
      ['ok','partial','blocked','error'].includes(status) &&
      Number.isSafeInteger(requests) && requests >= 0 && requests <= 100 &&
      Array.isArray(bars) && bars.length <= SYMBOLS.length &&
      (status !== 'ok' || bars.length === SYMBOLS.length) &&
      (status !== 'partial' || bars.length < SYMBOLS.length) &&
      (!bars.length || (requests && ['ok','partial'].includes(status))), 'invalid provider attempt')
    attempts[provider] = {status,requests,received:bars.length,reason:reasons.has(reason) ? reason : 'provider_error'}
    const seen = new Set()
    for (const raw of bars) {
      const bar = cleanBar(raw, provider, lease, cutoff)
      requireValid(!seen.has(bar.symbol), 'duplicate observation')
      seen.add(bar.symbol)
      groups[bar.symbol].push(bar)
    }
  }
  requireValid(Object.values(attempts).some(a => a.requests > 0), 'no provider requests')
  return {groups, attempts}
}

function compare(observations) {
  const [a,b] = observations
  const fields = b ? OHLC.filter(key => different(a[key], b[key])) : []
  const status = !a ? 'missing' : !b ? 'unconfirmed' : fields.length ? 'conflict' : 'matched'
  return {status, primary:a?.source === 'alpaca' ? a : null, observations,
    issues:fields.length ? [{sources:[a.source,b.source],fields}] : [],
    volume_disagreement:!!b && a.volume !== b.volume,
    volume_scope_differs:!!b && a.volume_scope !== b.volume_scope}
}

async function verify(row) {
  requireValid(row && await digest(row.payload) === row.id, 'snapshot integrity failure')
  const packet = JSON.parse(row.payload)
  requireValid(packet.mode === 'live' && packet.schema === 'v23.9' && packet.trading_approved === false &&
    packet.day === row.day && packet.phase === row.phase && packet.cutoff === iso(row.cutoff) &&
    packet.attempt === row.attempt, 'snapshot scope mismatch')
  return {...packet,snapshot_id:row.id}
}

export async function readSnapshot(db,sid) {
  requireValid(typeof sid === 'string' && /^[a-f0-9]{64}$/.test(sid), 'invalid snapshot id')
  return verify(await db.prepare('SELECT * FROM ta_v239_snapshots WHERE id=?').bind(sid).first())
}

async function history(db,day) {
  // Bounded to 3 phases x 3 attempts for a single session.
  const {results} = await db.prepare('SELECT * FROM ta_v239_snapshots WHERE day=? ORDER BY cutoff')
    .bind(day).all()
  return Promise.all(results.map(verify))
}

async function buildRows(groups,prior) {
  const latest = new Map()
  for (const packet of prior) {
    for (const row of Object.values(packet.rows)) {
      for (const bar of row.observations) latest.set(bar.symbol + ':' + bar.source, bar)
    }
  }
  const rows = {}, counts = {slots:SYMBOLS.length,observations:0,volume_disagreements:0,changed_observations:0}
  const bars = Object.values(groups).flat()
  const ids = await Promise.all(bars.map(b => digest(JSON.stringify(b))))
  for (const [i,bar] of bars.entries()) {
    const old = latest.get(bar.symbol + ':' + bar.source)
    bar.observation_id = ids[i]
    bar.previous_id = old?.observation_id ?? null
    bar.changed_fields = old ? [...OHLC,'volume','volume_scope'].filter(k => bar[k] !== old[k]) : []
    if (bar.changed_fields.length) counts.changed_observations++
  }
  for (const symbol of SYMBOLS) {
    const row = compare(groups[symbol])
    counts[row.status] = (counts[row.status] ?? 0) + 1
    counts.observations += row.observations.length
    if (row.volume_disagreement) counts.volume_disagreements++
    rows[symbol] = row
  }
  return {rows,counts}
}

export async function saveSnapshot(db, lease, cutoffMs, responses, {retry=false,retryAfterMs=0}={}) {
  const retry_at = retryAt(lease,cutoffMs,retry,retryAfterMs)
  const {day,phase,attempt} = lease
  const {groups,attempts} = collect(lease,cutoffMs,responses)
  const historyRows = await history(db,day)
  const prior = historyRows.filter(p => Date.parse(p.cutoff) < cutoffMs)
  const parent = prior.at(-1)?.snapshot_id ?? null
  const {rows,counts} = await buildRows(groups,prior)
  const payload = JSON.stringify({schema:'v23.9',mode:'live',day,phase,attempt,cutoff:iso(cutoffMs),
    previous_snapshot:parent,attempts,counts,rows,retry_at,tolerance_usd:'0.015',trading_approved:false})
  const sid = await digest(payload)
  const previous = historyRows.find(p => p.snapshot_id === sid)
  if (previous) return previous // Readback after a lost acknowledgement.
  requireValid(prior.length === historyRows.length, 'out of order snapshot')
  // D1 batch is one transaction. Both inserts depend on the winning lease token.
  // json_each expands up to 100 observations inside SQLite without 100 subrequests.
  const result = await db.batch([
    finish(db,lease,retry_at,sid,parent),
    db.prepare(`INSERT INTO ta_v239_snapshots(id,day,phase,cutoff,attempt,payload)
      SELECT snapshot_id,day,phase,?,attempt,? FROM ta_v239_jobs WHERE token=? AND snapshot_id=?
      ON CONFLICT(id) DO NOTHING`).bind(cutoffMs,payload,lease.token,sid),
    db.prepare(`INSERT INTO ta_v239_observations(id,snapshot_id,day,symbol,source,fetched,previous_id)
      SELECT json_extract(b.value,'$.observation_id'),s.id,s.day,r.key,json_extract(b.value,'$.source'),
        json_extract(b.value,'$.fetched_at'),json_extract(b.value,'$.previous_id')
      FROM ta_v239_snapshots AS s JOIN ta_v239_jobs AS j ON j.snapshot_id=s.id,
        json_each(s.payload,'$.rows') AS r, json_each(r.value,'$.observations') AS b
      WHERE s.id=? AND j.token=? ON CONFLICT(id) DO NOTHING`).bind(sid,lease.token),
  ])
  if (!result[0].results.length) {
    const exists = await db.prepare('SELECT id FROM ta_v239_snapshots WHERE id=?').bind(sid).first()
    requireValid(exists, 'stale lease')
  }
  return readSnapshot(db,sid)
}

export async function progress(db) {
  let attempted=0, observed=0, onTime=0, matched=0
  const last_states = {}
  for (const day of DAYS) {
    const packets = await history(db,day)
    if (!packets.length) continue
    attempted += SYMBOLS.length
    for (const t of SYMBOLS) {
      if (packets.some(p => p.rows[t].primary)) observed++
      if (packets.some(p => p.rows[t].primary && Date.parse(p.cutoff) <= byMorning(day))) onTime++
      if (packets.some(p => p.rows[t].status === 'matched')) matched++
      const status = packets.at(-1).rows[t].status
      last_states[status] = (last_states[status] ?? 0) + 1
    }
  }
  return {days:DAYS, slots:SYMBOLS.length*DAYS.length, attempted, primary_seen:observed,
    primary_by_morning:onTime, ever_matched:matched, last_states, proposed_target:495,
    morning:'05:00 Asia/Jerusalem next calendar day', trading_approved:false}
}
