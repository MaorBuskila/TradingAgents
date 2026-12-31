// Offline inputs only. The session is supplied independently by the caller,
// never inferred from the most recent vendor bar or the wall clock.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readdirSync, readFileSync} from 'node:fs'
import {join} from 'node:path'
import {rank} from '../stage4a/daily.mjs'

export function market(rows, day, symbols) {
  const ranked = rank(rows) // Stage 3 OHLCV validation + Stage 4A panel contract
  assert.equal(ranked[0].day, day, 'unexpected market session')
  assert.equal(new Set(rows.map(r => r.priceId)).size, rows.length, 'reused price snapshot')
  if (symbols !== undefined) {
    assert.deepEqual([...symbols].sort(), ranked.map(r => r.symbol).sort(), 'universe mismatch')
  }
  return {day, count: ranked.length, bars: rows[0].bars.length, ranked}
}

export function loadPanel(dir, day) {
  const files = readdirSync(dir, {withFileTypes: true})
    .filter(f => f.isFile() && /^[A-Z]{1,6}\.json$/.test(f.name))
    .map(f => f.name).sort()
  const rows = files.map(file => {
    const {symbol, priceId, source, basis, currency, timeframe, bars} =
      JSON.parse(readFileSync(join(dir, file), 'utf8'))
    assert.equal(file, symbol + '.json', 'mislabelled panel file')
    // Like Stage 4B windowAt, exclude all later bars and unverified events.
    return {symbol, priceId, source, basis, currency, timeframe,
      bars: bars.filter(b => b.day <= day).slice(-300)}
  })
  market(rows, day)
  return rows
}

// SM-006.3 latest.tsv has no filing dates. Bind its exact public content to
// the documented quarter. Retrospective, partial coverage, gross increases
// only. Never feed this into scoring, portfolio construction or paper orders.
const digest = 'd83092859755a1904c576e7dbf1978f328ada30270626f89b35c9ad223075926'
export function smartMoney(tsv, day) {
  const result = (status, bySymbol = {}) => ({status, quarter:'2026Q3', bySymbol})
  if (!tsv) return result('missing')
  if (typeof tsv !== 'string' || typeof day !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(Date.parse(day)) ||
      new Date(day).toISOString().slice(0, 10) !== day) return result('unverified')
  const normalized = tsv.replaceAll('\r\n', '\n').trimEnd() + '\n'
  if (createHash('sha256').update(normalized).digest('hex') !== digest) return result('unverified')
  // First session after the 50-day cutoff through the next cutoff.
  if (day <= '2026-11-19') return result('future')
  if (day > '2027-02-19') return result('stale')
  const bySymbol = {}
  for (const line of normalized.trimEnd().split('\n').slice(1)) {
    const [symbol, , , previous] = line.split('\t')
    const record = bySymbol[symbol] ??= {voters:0, newPositions:0}
    record.voters++
    if (previous === '0') record.newPositions++
  }
  return result('available', bySymbol)
}
