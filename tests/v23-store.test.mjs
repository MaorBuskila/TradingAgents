// Deterministic local tests, no live provider requests or hosted database writes.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { openD1, schema } from './v23-d1.mjs'
import {
  DAYS, PHASES, SYMBOLS, claim, failLease, saveSnapshot, progress, readSnapshot, windowFor,
} from '../worker/v23/store.mjs'

const day = DAYS[0]
const early = windowFor(day, 'early').start
const late = windowFor(day, 'late').start
const stamp = ms => new Date(ms).toISOString()
const count = (db, table) => db.raw.prepare('SELECT count(*) AS n FROM ta_v239_' + table).get().n

function instance(t) {
  const db = openD1()
  t.after(() => db.close())
  return db
}

function fixture(lease, symbols = ['NVDA']) {
  const sources = lease.phase === 'early' ? ['alpaca'] : ['alpaca','massive']
  return Object.fromEntries(sources.map(provider => {
    const primary = provider === 'alpaca'
    return [provider, {day:lease.day,provider,requests:1,
      status:symbols.length === SYMBOLS.length ? 'ok' : 'partial',
      bars:symbols.map(symbol => ({
        symbol, date:lease.day, source:provider, basis:'raw',currency:'USD',session:'regular',
        timestamp:stamp(Date.parse(lease.day + 'T' + (primary ? '00' : '20') + ':00:00-05:00')),
        fetched_at:stamp(lease.started), volume_scope:primary ? 'sip_daily' : 'massive_23h',
        low:90,open:95,high:115,close:100,volume:primary ? 400 : 500.25,
      }))}]
  }))
}

test('pinned universe, isolated private schema, and half-day boundaries', t => {
  const db = instance(t)
  db.raw.exec(schema) // repeatable migration
  assert.equal(schema.split('--> statement-breakpoint').length, 7)
  assert.deepEqual(SYMBOLS,JSON.parse(readFileSync(new URL('../scripts/v23_universe.json',import.meta.url))))
  assert.equal(new Set(SYMBOLS).size,50)
  assert.equal(DAYS.length,10)
  assert.equal(stamp(early),'2026-12-24T18:30:00.000Z')
  assert.equal(stamp(late),'2026-12-25T01:15:00.000Z')
  assert.equal(stamp(windowFor(day,'next').start),'2026-12-28T05:00:00.000Z')
  assert.equal(stamp(windowFor(DAYS.at(-1),'next').start),'2027-01-11T05:00:00.000Z')
  assert.throws(() => windowFor('2026-12-25','early'))
  assert.throws(() => windowFor(day,'archive'))
  assert.ok(db.raw.prepare("SELECT name FROM sqlite_master WHERE type='table'").all()
    .every(({name}) => name.startsWith('ta_v239_')))
})

test('overlapping claims and late or stale owner cannot write', async t => {
  const db = instance(t)
  assert.equal(await claim(db,day,'early',early-1),null)
  assert.equal(await claim(db,day,'early',late),null)
  const leases = await Promise.all(Array.from({length:10},() => claim(db,day,'early',early)))
  assert.equal(leases.filter(Boolean).length,1)
  const old = leases.find(Boolean)
  await assert.rejects(saveSnapshot(db,old,old.expires,fixture(old)), /expired/)
  const takeover = await claim(db,day,'early',old.expires)
  assert.equal(takeover.attempt,2)
  await assert.rejects(saveSnapshot(db,old,early,fixture(old)), /stale/)
  await assert.rejects(failLease(db,old,early), /stale/)
  await assert.rejects(saveSnapshot(db,{...takeover, expires:takeover.expires+1},takeover.started,fixture(takeover)))
  assert.equal(count(db,'snapshots'),0)
  assert.equal(count(db,'observations'),0)
  await saveSnapshot(db,takeover,takeover.started,fixture(takeover))
  assert.equal(await claim(db,day,'early',takeover.expires),null)
})

test('durable retry counters, cooldown, attempt limit, window boundary', async t => {
  const db = instance(t)
  const first = await claim(db,day,'early',early)
  const failure = await failLease(db,first,early,{retry:true,retryAfterMs:95000})
  assert.equal(failure.retry_at,early+95000)
  assert.equal(await claim(db,day,'early',failure.retry_at-1), null)
  const second = await claim(db,day,'early',failure.retry_at)
  const one = await saveSnapshot(db,second,second.started,fixture(second),{retry:true})
  assert.equal(one.retry_at,second.started+120000)
  const third = await claim(db,day,'early',one.retry_at)
  const two = await saveSnapshot(db,third,third.started,fixture(third),{retry:true})
  assert.equal(two.retry_at,null)
  assert.equal(await claim(db,day,'early',third.started+300000), null)
  assert.equal((await progress(db)).primary_seen,1)
  const end = windowFor(day,'late').end
  const last = await claim(db,day,'late',end-1)
  assert.equal(last.expires,end)
  assert.equal((await failLease(db,last,end-1)).retry_at,null)
})

test('revisions preserve full history, scope, errors and primary order', async t => {
  const db = instance(t)
  const first = await claim(db,day,'early',early)
  const original = await saveSnapshot(db,first,early,fixture(first))
  assert.equal(original.rows.NVDA.status,'unconfirmed')
  assert.equal(original.rows.AAPL.status,'missing')
  assert.deepEqual(await saveSnapshot(db,first,early,fixture(first)),original)
  const second = await claim(db,day,'late',late)
  const {alpaca,massive} = fixture(second,['NVDA','AAPL'])
  alpaca.bars[0].close = 102
  massive.bars[0].close = 102.015
  massive.bars[1].close = 100.015001
  massive.bars[1].secret = 'hidden'
  const revision = await saveSnapshot(db,second,late,{massive,alpaca})
  assert.equal(revision.previous_snapshot,original.snapshot_id)
  assert.equal(revision.rows.NVDA.status,'matched')
  assert.equal(revision.rows.NVDA.primary.previous_id,original.rows.NVDA.primary.observation_id)
  assert.equal(revision.rows.NVDA.primary.source,'alpaca')
  assert.deepEqual(revision.rows.NVDA.primary.changed_fields,['close'])
  assert.equal(revision.rows.NVDA.observations[1].volume,500.25)
  assert.equal(revision.rows.NVDA.volume_scope_differs,true)
  assert.equal(revision.rows.AAPL.status,'conflict')
  assert.deepEqual(revision.rows.AAPL.issues[0].fields,['close'])
  assert.equal(revision.counts.changed_observations,1)
  assert.equal(JSON.stringify(revision).includes('hidden'),false)
  assert.deepEqual(await readSnapshot(db,original.snapshot_id),original)
  assert.equal(count(db,'observations'),5)
  const third = await claim(db,day,'next',windowFor(day,'next').start)
  const missing = fixture(third)
  Object.assign(missing.alpaca,{status:'error',reason:'Bearer hidden',bars:[]})
  const partial = await saveSnapshot(db,third,third.started,missing)
  assert.equal(partial.rows.NVDA.primary,null)
  assert.equal(partial.attempts.alpaca.reason,'provider_error')
  assert.equal(JSON.stringify(partial).includes('hidden'),false)
  assert.equal((await progress(db)).ever_matched,1)
})

test('malformed bars and untrusted replay wrappers fail closed before commit', async t => {
  const db = instance(t)
  const lease = await claim(db,day,'late',late)
  const wrong = [{date:'2026-12-25'},{symbol:'TEVA'},{currency:'ILS'},{source:'massive'},
    {family:'other'},{volume_scope:'massive_23h'},{session:'extended'},{basis:'adjusted'},
    {timestamp:'invalid'},{timestamp:stamp(early)},{fetched_at:stamp(late-1)},
    {fetched_at:stamp(late+1)},{volume:NaN},{volume:-1},{open:'100'},{close:116},{low:96},
    {high:Infinity},{high:true},{close:null}]
  for (const change of wrong) {
    const batch = fixture(lease)
    Object.assign(batch.alpaca.bars[0],change)
    await assert.rejects(saveSnapshot(db,lease,late,batch))
  }
  const duplicate = fixture(lease,['AAPL','AAPL'])
  await assert.rejects(saveSnapshot(db,lease,late,duplicate),/duplicate/)
  await assert.rejects(saveSnapshot(db,lease,late,{...fixture(lease),extra:{}}))
  for (const change of [{status:'ok'},{status:'blocked'},{day:'2026-12-23'},
    {requests:0},{provider:'other'}]) {
    const batch = fixture(lease)
    Object.assign(batch.alpaca,change)
    await assert.rejects(saveSnapshot(db,lease,late,batch))
  }
  assert.equal(count(db,'snapshots'),0)
  assert.equal((await progress(db)).attempted,0)
})

test('D1 batch rolls back a mid-write failure, immutable rows and hash guard', async t => {
  const db = instance(t)
  const owner = await claim(db,day,'early',early)
  db.raw.exec("CREATE TRIGGER fault BEFORE INSERT ON ta_v239_observations BEGIN SELECT RAISE(ABORT,'injected'); END")
  await assert.rejects(saveSnapshot(db,owner,early,fixture(owner)),/injected/)
  assert.equal(count(db,'snapshots'),0)
  assert.equal(count(db,'observations'),0)
  db.raw.exec('DROP TRIGGER fault')
  const success = await saveSnapshot(db,owner,early,fixture(owner))
  for (const table of ['snapshots','observations']) {
    assert.throws(() => db.raw.exec('DELETE FROM ta_v239_' + table), /immutable/)
    assert.throws(() => db.raw.exec('UPDATE ta_v239_' + table + ' SET id=id'), /immutable/)
  }
  db.raw.exec("DROP TRIGGER ta_v239_block_snapshot_update; UPDATE ta_v239_snapshots SET payload='{}'")
  await assert.rejects(readSnapshot(db,success.snapshot_id),/integrity/)
  await assert.rejects(progress(db),/integrity/)
})

test('synthetic 10 x 50 sessions across three phases count 500, never 1500', async t => {
  const db = instance(t)
  for (const d of DAYS) {
    for (const phase of PHASES) {
      const when = windowFor(d,phase).start
      const lease = await claim(db,d,phase,when)
      const packet = await saveSnapshot(db,lease,when,fixture(lease,SYMBOLS))
      assert.equal(packet.counts.observations,phase === 'early' ? 50 : 100)
      assert.equal(packet.trading_approved,false)
    }
  }
  const stats = await progress(db)
  assert.equal(count(db,'observations'),2500)
  assert.equal(count(db,'snapshots'),30)
  assert.equal(stats.attempted,500)
  assert.equal(stats.primary_seen,500)
  assert.equal(stats.primary_by_morning,500)
  assert.equal(stats.ever_matched,500)
  assert.deepEqual(stats.last_states,{matched:500})
  assert.equal(stats.trading_approved,false)
})

test('morning target counts only captures by 05:00 Jerusalem, inclusive', async t => {
  const db = instance(t)
  for (const [i,d] of DAYS.slice(0,2).entries()) {
    const when = Date.parse(d+'T05:00:00+02:00') + 86400000 + i
    const lease = await claim(db,d,'late',when)
    await saveSnapshot(db,lease,when,fixture(lease))
  }
  const stats = await progress(db)
  assert.equal(stats.primary_seen,2)
  assert.equal(stats.primary_by_morning,1)
})
