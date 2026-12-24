// Optional local integration check. No deployment, external fetch or account.
// Node 24, miniflare 4.20260730.0, esbuild 0.28.2. Run from this checkout with
// node tests/v23-miniflare.mjs, or copy this file next to an isolated
// node_modules and supply an absolute checkout root as the sole argument.
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { Miniflare } from 'miniflare'
import { build } from 'esbuild'

const checkout = process.argv[2] ?? resolve(dirname(fileURLToPath(import.meta.url)), '..')
const root = resolve(checkout, 'worker/v23')
const { DAYS, PHASES, SYMBOLS, windowFor } = await import(pathToFileURL(join(root, 'store.mjs')))
assert.deepEqual(SYMBOLS, JSON.parse(readFileSync(resolve(root, '../../scripts/v23_universe.json'))))
const schema = readFileSync(join(root, 'schema.sql'), 'utf8')
  .split('--> statement-breakpoint').map(x => x.trim()).filter(Boolean)

// The test-only local fetch harness drives a synthetic clock. The real private
// scheduled method has no fetch route and is invoked separately with its gate off.
const entry = `
import worker from './worker.mjs'
import { runTick } from './schedule.mjs'
import { readSnapshot, progress } from './store.mjs'
export default {
  async fetch(request, env) {
    const { now, mode, sid } = await request.json()
    const db = env.V23_DB
    if (mode === 'read') {
      const p = await readSnapshot(db, sid)
      return Response.json({ counts: p.counts, id: p.snapshot_id, day: p.day,
        phase: p.phase, prev: p.previous_snapshot })
    }
    if (mode === 'status') return Response.json(await progress(db))
    if (mode === 'scheduled-off') {
      let stopped = false
      const result = await worker.scheduled({ noRetry() { stopped = true } },
        { ...env, V23_PILOT_ENABLED: '0' }, {})
      return Response.json({ ...result, stopped })
    }
    return Response.json(await runTick(mode === 'off' ? { ...env, V23_PILOT_ENABLED: '0' } : env,
      { clock: () => now }))
  }
}`
const bundle = await build({ stdin: { contents: entry, resolveDir: root, loader: 'js' },
  bundle: true, format: 'esm', platform: 'browser', target: 'es2022', write: false })
const fake = 'SIMULATED-CREDENTIAL-NOT-FOR-USE'
const calls = { alpaca: 0, massive: 0 }

async function fixture(request) {
  const u = new URL(request.url)
  const alpaca = u.hostname === 'data.alpaca.markets'
  let day
  assert.equal(u.protocol, 'https:')
  assert.equal(request.method, 'GET')
  assert.ok(!request.url.includes(fake))
  if (alpaca) {
    day = u.searchParams.get('start').slice(0, 10)
    assert.equal(u.pathname, '/v2/stocks/bars')
    assert.equal(request.headers.get('APCA-API-SECRET-KEY'), fake)
    assert.equal(u.searchParams.get('feed'), 'sip')
    assert.equal(u.searchParams.get('adjustment'), 'raw')
    assert.equal(u.searchParams.get('symbols'), SYMBOLS.join(','))
    calls.alpaca++
    if (calls.alpaca === 1) {
      return new Response('retry', { status: 429, headers: { 'Retry-After': '90' } })
    }
  } else {
    assert.equal(u.hostname, 'api.massive.com')
    assert.equal(request.headers.get('Authorization'), 'Bearer ' + fake)
    assert.equal(u.searchParams.get('adjusted'), 'false')
    day = u.pathname.split('/').at(-1)
    calls.massive++
  }
  assert.ok(DAYS.includes(day))
  const bar = { o: 101, h: 104, l: 99, c: 102, v: alpaca ? 300 : 321.25,
    t: alpaca ? day + 'T05:00:00Z' : Date.parse(day + 'T20:00:00-05:00') }
  if (alpaca) {
    return Response.json({ bars: Object.fromEntries(SYMBOLS.map(s => [s, [bar]])), next_page_token: null })
  }
  const results = SYMBOLS.map(T => ({ T, ...bar }))
  if (calls.massive === 1) {
    results[0].c = 102.2
    for (let i = 0; i < 11000; i++) results.push({ ...bar, T: 'ZZ' + i })
  }
  return Response.json({ adjusted: false, resultsCount: results.length, results, status: 'OK' })
}

function start(dir) {
  return new Miniflare({
    modules: true, host: '127.0.0.1', cf: false, compatibilityDate: '2026-03-01',
    script: bundle.outputFiles[0].text, d1Persist: dir,
    d1Databases: { V23_DB: 'ta-private-simulation-only' },
    bindings: { APCA_API_KEY_ID: fake, APCA_API_SECRET_KEY: fake, MASSIVE_API_KEY: fake,
      V23_ALPACA_AUTHORIZED: '1', V23_MASSIVE_AUTHORIZED: '1', V23_PILOT_ENABLED: '1' },
    outboundService: fixture,
  })
}

let ticks = 0, worker
async function run(now, mode = 'tick', sid) {
  if (mode === 'tick') ticks++
  const r = await worker.dispatchFetch('https://private-test.invalid/', {
    method: 'POST', body: JSON.stringify({ now, mode, sid }),
  })
  const raw = await r.text()
  assert.equal(r.status, 200)
  assert.ok(!raw.includes(fake))
  return JSON.parse(raw)
}

const startAt = performance.now()
const dir = mkdtempSync(join(tmpdir(), 'v23-private-test-'))
try {
  worker = start(dir)
  const db = await worker.getD1Database('V23_DB')
  for (const st of schema) await db.prepare(st).run()
  const now = windowFor(DAYS[0], 'early').start
  assert.deepEqual(await run(now, 'scheduled-off'), {
    status: 'disabled', jobs: [], trading_approved: false, stopped: true,
  })
  assert.equal((await run(now, 'off')).status, 'disabled')
  assert.equal((await run(now - 1)).jobs.length, 0)
  assert.deepEqual(calls, { alpaca: 0, massive: 0 })
  const x = await run(now)
  assert.equal(x.jobs[0].status, 'retry')
  assert.equal(x.jobs[0].retry_at, now + 90000)
  assert.equal((await run(now + 89000)).jobs[0].status, 'not_due')
  const two = await Promise.all([run(now + 90001), run(now + 90001)])
  assert.equal(two.filter(r => r.jobs[0].status === 'complete').length, 1)
  assert.equal(calls.alpaca, 2)
  const sid = two.flatMap(v => v.jobs).find(j => j.snapshot_id).snapshot_id
  const first = await run(0, 'read', sid)
  assert.equal(first.counts.unconfirmed, 50)
  const phases = DAYS.flatMap(day => PHASES.map(phase =>
    ({ day, phase, at: windowFor(day, phase).start }))).sort((x, y) => x.at - y.at)
  const receipts = [sid]
  for (const { day, phase, at } of phases.slice(1)) {
    const result = await run(at)
    const active = result.jobs.find(j => j.day === day && j.phase === phase)
    assert.equal(active?.status, 'complete')
    assert.equal(result.trading_approved, false)
    if (day === DAYS[0] && phase === 'late') assert.equal(active.counts.conflict, 1)
    if (day === DAYS[0] && phase === 'next') assert.equal(active.counts.changed_observations, 1)
    receipts.push(active.snapshot_id)
  }
  assert.equal(new Set(receipts).size, 30)
  const state = await run(0, 'status')
  assert.equal(state.primary_by_morning, 500)
  assert.equal(state.attempted, 500)
  assert.equal(state.trading_approved, false)
  assert.deepEqual(calls, { alpaca: 31, massive: 20 })
  const counts = await db.prepare(`SELECT
    (SELECT count(*) FROM ta_v239_observations) AS observations,
    (SELECT count(*) FROM ta_v239_snapshots) AS snapshots,
    (SELECT count(*) FROM ta_v239_jobs) AS jobs`).first()
  assert.equal(counts.observations, 2500)
  assert.equal(counts.jobs, 30)
  assert.equal(counts.snapshots, 31)
  const check = await db.prepare('SELECT count(*) AS n FROM ta_v239_snapshots WHERE instr(payload,?) > 0')
    .bind(fake).first()
  assert.equal(check.n, 0)
  const newest = await run(0, 'read', receipts.at(-1))
  assert.equal(newest.day, DAYS.at(-1))
  await worker.dispose()
  worker = start(dir)
  assert.deepEqual(await run(0, 'read', sid), first)
  assert.deepEqual(await run(0, 'status'), state)
  assert.deepEqual(await run(0, 'read', receipts.at(-1)), newest)
  const version = JSON.parse(readFileSync(new URL(import.meta.resolve('miniflare/package.json')))).version
  console.log(JSON.stringify({
    type: 'local-simulation-only', runtime: 'Cloudflare workerd / Miniflare', version,
    live_provider_requests: 0, synthetic_provider_requests: calls, schema_statements: schema.length,
    simulated_counts: counts, simulation: state, concurrent_duplicate_suppressed: true,
    retry_after_90s: true, old_snapshot_after_restart: true, newest_snapshot_after_restart: true,
    disabled_scheduled_handler: true, original_mismatch_and_revised_value: true,
    massive_large_sample: 11050, ticks, execution_ms: Math.round(performance.now() - startAt),
  }))
} finally {
  try { await worker?.dispose() } finally { rmSync(dir, { recursive: true, force: true }) }
}
