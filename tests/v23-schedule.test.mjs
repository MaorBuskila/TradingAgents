// All responses and clocks here are synthetic. No provider, cloud account or network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openD1 } from './v23-d1.mjs';
import { DAYS, PHASES, SYMBOLS, windowFor, progress, readSnapshot } from '../worker/v23/store.mjs';
import { runTick, activeWindows } from '../worker/v23/schedule.mjs';

const early = windowFor(DAYS[0], 'early').start, late = windowFor(DAYS[0], 'late').start;
const credentials = {
  V23_PILOT_ENABLED: '1', V23_ALPACA_AUTHORIZED: '1', V23_MASSIVE_AUTHORIZED: '1',
  APCA_API_KEY_ID: 'test-id', APCA_API_SECRET_KEY: 'unit-secret', MASSIVE_API_KEY: 'unit-massive',
};

function fixture(t) {
  const db = openD1();
  t.after(() => db.close());
  return { ...credentials, V23_DB: db };
}

function ok(endpoint) {
  const url = new URL(endpoint);
  const bar = { o: 11, h: 12, l: 10, c: 11.25, v: 19 };
  if (url.hostname === 'data.alpaca.markets') {
    const t = new Date(url.searchParams.get('start')).toISOString();
    return Response.json({ bars: Object.fromEntries(SYMBOLS.map(s => [s, [{ ...bar, t }]])) });
  }
  assert.equal(url.hostname, 'api.massive.com');
  const t = Date.parse(url.pathname.slice(-10) + 'T20:00:00-05:00');
  return Response.json({ status: 'OK', adjusted: false,
    results: SYMBOLS.map(T => ({ T, t, ...bar, v: 19.5 })) });
}

function tick(env, now, fetchImpl = ok) {
  return runTick(env, { clock: () => now, fetchImpl });
}

test('market calendar and overlaps honor the frozen half-open intervals', () => {
  const at = iso => activeWindows(Date.parse(iso)).map(w => [w.day, w.phase]);
  assert.deepEqual(at('2026-12-24T18:29:59Z'), []);
  assert.deepEqual(at('2026-12-24T18:30:00Z'), [[DAYS[0], 'early']]);
  assert.deepEqual(at('2026-12-25T01:15:00Z'), [[DAYS[0], 'late']]);
  assert.deepEqual(at('2026-12-25T05:00:00Z'), []);
  assert.deepEqual(at('2026-12-28T21:30:00Z'), [[DAYS[1], 'early'], [DAYS[0], 'next']]);
  assert.deepEqual(at('2027-01-01T21:30:00Z'), []);
  assert.deepEqual(at('2027-01-11T22:30:00Z'), [[DAYS.at(-1), 'next']]);
  assert.deepEqual(at('2027-01-12T05:00:00Z'), []);
});

test('disabled, missing secrets, missing private DB and outside sampling periods make no calls', async t => {
  const env = fixture(t);
  let calls = 0;
  const track = () => { calls++; };
  assert.equal((await tick({ ...env, V23_PILOT_ENABLED: '0' }, early, track)).status, 'disabled');
  assert.equal((await tick({ V23_PILOT_ENABLED: '1' }, early, track)).status, 'no_enabled_providers');
  assert.equal((await tick({ ...credentials, DB: env.V23_DB }, early, track)).status, 'missing_private_database');
  assert.equal((await tick(env, early - 1, track)).status, 'outside_window');
  assert.equal((await tick({ ...env, V23_ALPACA_AUTHORIZED: '0' }, early, track)).jobs[0].status,
    'no_enabled_providers');
  assert.equal(calls, 0);
  assert.equal((await progress(env.V23_DB)).attempted, 0);
});

test('concurrent ticks have one owner and cannot double the provider requests', async t => {
  const env = fixture(t);
  let calls = 0;
  const track = url => { calls++; return ok(url); };
  const pair = await Promise.all([tick(env, late, track), tick(env, late, track)]);
  assert.deepEqual(pair.map(r => r.jobs[0].status).sort(), ['complete', 'not_due']);
  assert.equal(calls, 2);
  assert.doesNotMatch(JSON.stringify(pair), /unit-|test-id|Bearer/);
  const saved = pair.find(r => r.jobs[0].snapshot_id).jobs[0];
  const read = await readSnapshot(env.V23_DB, saved.snapshot_id);
  assert.equal(read.counts.matched, 50);
  assert.equal(read.rows.NVDA.volume_scope_differs, true);
  assert.equal(read.trading_approved, false);
});

test('provider authorization is isolated and missing corroboration stays unconfirmed', async t => {
  const env = { ...fixture(t), V23_MASSIVE_AUTHORIZED: '0' };
  const job = (await tick(env, late)).jobs[0];
  assert.equal(job.status, 'incomplete');
  assert.equal(job.counts.unconfirmed, 50);
  assert.equal(job.attempts.massive.requests, 0);
  assert.equal(job.attempts.massive.reason, 'authorization_required');
});

test('429 Retry-After persists and a later successful tick preserves the first receipt', async t => {
  const env = fixture(t);
  const after = new Date(early + 180_000).toUTCString();
  const limited = () => new Response('private', { status: 429, headers: { 'Retry-After': after } });
  const job = (await tick(env, early, limited)).jobs[0];
  assert.equal(job.status, 'retry');
  assert.equal(job.retry_at, early + 180_000);
  assert.equal((await tick(env, job.retry_at - 1)).jobs[0].status, 'not_due');
  const done = (await tick(env, job.retry_at)).jobs[0];
  assert.equal(done.attempt, 2);
  assert.equal(done.status, 'complete');
  assert.equal((await readSnapshot(env.V23_DB, done.snapshot_id)).previous_snapshot, job.snapshot_id);
  const p = await progress(env.V23_DB);
  assert.equal(p.attempted, 50);
  assert.equal(p.primary_seen, 50);
});

test('a transient failure is retried at most twice and no error string leaks', async t => {
  const env = fixture(t);
  const boom = async () => { throw new Error(env.APCA_API_SECRET_KEY); };
  const tries = [];
  for (const ms of [0, 60_000, 180_000, 400_000]) tries.push((await tick(env, early + ms, boom)).jobs[0]);
  assert.deepEqual(tries.map(j => j.status), ['retry', 'retry', 'incomplete', 'not_due']);
  assert.deepEqual(tries.slice(0, 3).map(j => j.retry_at), [early + 60_000, early + 180_000, null]);
  assert.doesNotMatch(JSON.stringify(tries), /unit-secret/);
});

test('access denial halts even when the other source has a transient error', async t => {
  const env = fixture(t);
  const blocked = url => new Response('', { status: url.includes('alpaca') ? 403 : 503 });
  const job = (await tick(env, late, blocked)).jobs[0];
  assert.equal(job.retry_at, null);
  assert.equal(job.attempts.alpaca.reason, 'access_denied');
  assert.equal((await tick(env, late + 200_000)).jobs[0].status, 'not_due');
});

test('failed storage transaction permits a later fenced retry, without a partial count', async t => {
  const env = fixture(t);
  const db = env.V23_DB;
  const batch = db.batch;
  db.batch = async () => { throw new Error('do not report me'); };
  const failure = (await tick(env, early)).jobs[0];
  assert.equal(failure.status, 'storage_error');
  assert.equal(failure.retry_at, early + 60_000);
  assert.equal((await progress(db)).attempted, 0);
  db.batch = batch;
  assert.equal((await tick(env, failure.retry_at)).jobs[0].status, 'complete');
});

test('window crossing discards a delayed response', async t => {
  const env = fixture(t);
  let now = late - 1;
  const report = await runTick(env, { clock: () => now, fetchImpl: url => { now = late; return ok(url); } });
  assert.equal(report.jobs[0].status, 'window_or_lease_expired');
  assert.equal((await progress(env.V23_DB)).attempted, 0);
});

test('simulated full study yields 30 snapshots but just 500 distinct day-symbol slots', async t => {
  const env = fixture(t);
  const times = DAYS.flatMap(d => PHASES.map(p => windowFor(d, p).start)).sort((a, b) => a - b);
  let requests = 0;
  const ids = new Set();
  for (const ms of times) {
    const result = await tick(env, ms, url => { requests++; return ok(url); });
    for (const job of result.jobs) {
      if (job.status === 'not_due') continue;
      assert.equal(job.status, 'complete');
      ids.add(job.snapshot_id);
    }
  }
  assert.equal(ids.size, 30);
  assert.equal(requests, 50);
  const summary = await progress(env.V23_DB);
  assert.equal(summary.attempted, 500);
  assert.equal(summary.ever_matched, 500);
  assert.equal(summary.primary_by_morning, 500);
  assert.equal(summary.trading_approved, false);
});
