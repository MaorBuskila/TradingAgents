// Read-only integration of the 4B continuity ledger. No model, provider or job calls.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { createHash } from 'node:crypto'
import { rank, select } from '../stage4a/daily.mjs'
import { validate } from '../stage4a/reports.mjs'

function date(s) {
  return typeof s === 'string' && /^\d{4}-\d\d-\d\d$/.test(s) &&
    Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0,10) === s
}
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const read = path => JSON.parse(readFileSync(path, 'utf8'))

// source is a trusted SEC/portfolio snapshot from refreshSources, not user input.
// Reports are raw completed results ordered by ledger slot. Recompute prices,
// coverage rotation, SEC arithmetic and trace references before exposing a model.
export function validateSession({rows, source, reports, history = []}) {
  const {cutoff, account, filings} = source
  const day = cutoff.slice(0,10)
  assert(date(day) && cutoff.endsWith('Z') && Date.parse(cutoff) <= Date.now() &&
    Date.parse(account.effectiveAt) <= Date.parse(cutoff), 'invalid as-of')
  assert(Array.isArray(account.holdings), 'holdings required')
  const panel = rows.map(row => ({...row, events: [],
    bars: row.bars.filter(b => b.day <= day).slice(-300)}))
  const ranked = rank(panel)
  assert.equal(ranked[0].day, day, 'missing close')
  const last = new Map()
  for (const {symbol, session} of history) {
    assert(date(session) && session < day, 'invalid history')
    if ((last.get(symbol) || '') < session) last.set(symbol, session)
  }
  const selected = select(ranked, account.holdings, [], last)
  assert.deepEqual(Object.keys(filings).sort(), [...selected].sort(), 'filing cohort')
  assert.deepEqual(reports.map(r => r.symbol), selected, 'incomplete or reordered reports')
  const checked = reports.map((report, i) => {
    const symbol = selected[i]
    const f = filings[symbol].fact
    assert(date(f.period) && date(f.filed) && f.period < f.filed && f.filed < day, 'filing cutoff')
    assert([f.value, f.priorYearValue].every(x => Number.isFinite(x) && x > 0), 'SEC inputs')
    const bars = panel.find(row => row.symbol === symbol).bars
    const result = validate(report, symbol, day, bars, {[symbol]: f.cik})
    for (const [k, step] of report.trace.entries()) {
      if (step.name !== 'filing' && step.name !== 'yoy') continue
      const e = report.evidence[k]
      const expected = step.name === 'filing' ? f.value : 100 * (f.value / f.priorYearValue - 1)
      assert(e.source === f.url && e.day === f.filed && e.period === f.period &&
        Math.abs(e.value - expected) < 1e-7, 'SEC evidence mismatch')
    }
    return result
  })
  return {day, ranked, selected, reports: checked}
}

export function readSession(dir, rows, day) {
  assert(date(day), 'invalid day')
  const source = read(join(dir, day + '.json'))
  assert.equal(source.cutoff.slice(0,10), day)
  const db = new DatabaseSync(join(dir, 'historical.sqlite'), {readOnly: true})
  try {
    db.exec('BEGIN')
    const jobs = db.prepare('SELECT * FROM jobs WHERE session=? ORDER BY slot').all(day)
    assert(jobs.length === 5 && jobs.every((j,i) => j.state === 'done' && j.slot === i+1), 'pending jobs')
    const reports = jobs.map(j => JSON.parse(j.result))
    assert.deepEqual(jobs.map(j => j.symbol), reports.map(r => r.symbol), 'misbound job')
    const history = db.prepare("SELECT symbol,session FROM jobs WHERE session<? AND state='done'").all(day)
    const model = validateSession({rows, source, reports, history})
    const {cutoff, account, filings} = source
    const {ranked, selected} = model
    const facts = Object.keys(filings).sort().map(s => [s,filings[s].fact])
    const identity = db.prepare('SELECT identity FROM snapshots WHERE day=?').get(day)?.identity
    assert.equal(identity, digest([cutoff, account, facts, ranked]), 'changed source snapshot')
    const fingerprint = db.prepare('SELECT fingerprint FROM batches WHERE session=?').get(day)?.fingerprint
    const bars = s => rows.find(r => r.symbol === s).bars.filter(b => b.day <= day).slice(-300)
    assert.equal(fingerprint, digest(ranked.map(r => [r.symbol,bars(r.symbol),r.score,r.reasons])), 'changed bars')
    selected.forEach((s,i) => assert.deepEqual(read(join(dir, day, s+'.json')).report, reports[i], 'checkpoint conflict'))
    const html = readFileSync(join(dir, day, 'brief.html'), 'utf8')
    const archived = JSON.parse(html.split('id="model">')[1].split('</script>')[0])
    assert.deepEqual(archived, {day, ranked, reports: model.reports}, 'archived brief conflict')
    return {...model, holdings: account.holdings, effectiveAt: account.effectiveAt, cutoff}
  } finally {
    db.close()
  }
}
