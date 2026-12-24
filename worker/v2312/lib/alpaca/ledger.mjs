// One owner-private D1 row, holding only the latest diagnostic and latest
// usable daily prices. The caller authenticates the request before entry.
import { probe, SYMBOLS } from './adapter.mjs'

const DAY = '2026-12-23'
const LEASE = 90_000
const COOLDOWN = 45_000
const validKey = s => typeof s === 'string' && /^[!-~]{1,512}$/.test(s)
const reasons = new Set(['missing_credentials', 'access_denied', 'rate_limited',
  'too_early', 'transport_unavailable', 'http_error', 'invalid_response',
  'duplicate_bar', 'invalid_pagination', 'missing_symbols'])

// An odd generation holds a lease. A completed generation is even.
// A crashed owner can be replaced. Its generation can never write again.
const CLAIM = `INSERT INTO alpaca_check(id,generation,blocked_until) VALUES(1,1,?)
  ON CONFLICT(id) DO UPDATE SET generation=generation+1+(generation%2),
    blocked_until=excluded.blocked_until
  WHERE blocked_until<=?
  RETURNING generation`
const SAVE = `UPDATE alpaca_check SET generation=generation+1, blocked_until=?,
  latest=?, usable=COALESCE(?,usable)
  WHERE id=1 AND generation=? AND blocked_until>?
  RETURNING generation`
const READ = 'SELECT latest,usable,generation FROM alpaca_check WHERE id=1'

function requireValid(condition) {
  if (!condition) throw new Error('invalid_response')
}

// Apply a strict projection both when storing and when reading persisted data.
// No upstream envelopes, request headers, exception strings or account IDs.
function snapshot(value) {
  const { status, reason, day, asOf, requests } = value
  requireValid(day === DAY && typeof asOf === 'string' && new Date(asOf).toISOString() === asOf)
  requireValid(Number.isInteger(requests) && requests >= 0 && requests <= 3)
  requireValid(Array.isArray(value.rows) && value.rows.length <= SYMBOLS.length)
  const count = value.rows.length
  if (status === 'ok') requireValid(count === SYMBOLS.length && reason === null && requests > 0)
  else if (status === 'partial') {
    requireValid(count < SYMBOLS.length && reason === 'missing_symbols' && requests > 0)
  } else requireValid(['blocked','error'].includes(status) && reasons.has(reason) && !count)
  const seen = new Set()
  const rows = value.rows.map(({ symbol, open, high, low, close, volume }) => {
    requireValid(SYMBOLS.includes(symbol) && !seen.has(symbol))
    seen.add(symbol)
    requireValid([open,high,low,close,volume].every(n => Number.isFinite(n) && n > 0))
    requireValid(low <= Math.min(open, close) && high >= Math.max(open, close))
    return { symbol, open, high, low, close, volume }
  })
  return { status, reason, day, asOf, requests, rows }
}

async function measure(env, check) {
  try {
    return snapshot(await check({
      APCA_API_KEY_ID: env.APCA_API_KEY_ID,
      APCA_API_SECRET_KEY: env.APCA_API_SECRET_KEY,
    }))
  } catch {
    return { status:'error', reason:'invalid_response', day:DAY,
      asOf:new Date().toISOString(), requests:0, rows:[] }
  }
}

export async function panel(env, run = false, check = probe) {
  const keyReady = validKey(env?.APCA_API_KEY_ID)
  const secretReady = validKey(env?.APCA_API_SECRET_KEY)
  const base = { day:DAY, symbols:SYMBOLS, keyReady, secretReady,
    storageReady:false, last:null, success:null }
  if (!env?.DB) return { ...base, error:'storage_unavailable' }
  try {
    const db = env.DB
    let error = null
    let claimed = false
    if (run === true && keyReady && secretReady) {
      const now = Date.now()
      const lease = await db.prepare(CLAIM).bind(now + LEASE, now).first()
      if (lease) {
        claimed = true
        const measured = await measure(env, check)
        const raw = JSON.stringify(measured)
        const end = Date.now()
        const committed = await db.prepare(SAVE)
          .bind(end + COOLDOWN, raw, measured.rows.length ? raw : null, lease.generation, end).first()
        if (!committed) error = 'stale_check'
      }
    } else if (run === true) error = 'missing_credentials'
    const entry = await db.prepare(READ).first()
    if (claimed && !entry) throw new Error('readback_failed')
    if (run === true && !claimed && !error) error = entry?.generation % 2 ? 'check_in_progress' : 'cooldown'
    const last = entry?.latest == null ? null : snapshot(JSON.parse(entry.latest))
    const success = entry?.usable == null ? null : snapshot(JSON.parse(entry.usable))
    return { ...base, storageReady:true, last, success, error }
  } catch {
    return { ...base, error:'storage_unavailable' }
  }
}
