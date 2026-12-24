// Exercise the actual handler with a synthetic system clock and offline transport.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import worker from '../worker/v23/worker.mjs'
import { DAYS, SYMBOLS, progress, windowFor } from '../worker/v23/store.mjs'
import { openD1 } from './v23-d1.mjs'

const day = DAYS[0]
const now = windowFor(day,'early').start
const env = {
  V23_PILOT_ENABLED:'1', V23_ALPACA_AUTHORIZED:'1',
  APCA_API_KEY_ID:'unit-test', APCA_API_SECRET_KEY:'unit-secret',
}

function setup(t, epoch=now) {
  const V23_DB = openD1()
  t.after(() => V23_DB.close())
  t.mock.method(Date, 'now', () => epoch)
  const request = t.mock.method(globalThis,'fetch', async () => {
    const t = new Date(day + 'T00:00:00-05:00').toISOString()
    const bar = {t,o:12,h:13,l:10,c:11,v:400}
    return Response.json({bars:Object.fromEntries(SYMBOLS.map(s => [s,[bar]]))})
  })
  return {bindings:{...env,V23_DB},request}
}

test('scheduled only, disabled by default, no credentials or private details in status', async t => {
  const {bindings,request} = setup(t)
  delete bindings.V23_PILOT_ENABLED
  assert.deepEqual(Object.keys(worker),['scheduled'])
  assert.deepEqual(await worker.scheduled({}, bindings, {}), {
    status:'disabled', jobs:[], trading_approved:false,
  })
  assert.equal(request.mock.callCount(),0)
  assert.equal((await progress(bindings.V23_DB)).attempted,0)
})

test('delayed event cannot backdate collection, even with a spoofed clock', async t => {
  const {bindings,request} = setup(t, Date.parse('2027-02-01T16:00:00Z'))
  const result = await worker.scheduled({scheduledTime:now, clock:() => now}, bindings, {clock:() => now})
  assert.equal(result.status,'outside_window')
  assert.equal(request.mock.callCount(),0)
})

test('trusted timer reads actual runtime clock, disables retries, and awaits persistence', async t => {
  const {bindings,request} = setup(t)
  const noRetry = t.mock.fn()
  const event = {scheduledTime:0,noRetry}
  const result = await worker.scheduled(event,bindings,{})
  assert.deepEqual(result, {
    status:'checked', jobs:[{day,phase:'early',status:'complete'}], trading_approved:false,
  })
  assert.equal(noRetry.mock.callCount(),1)
  assert.equal((await progress(bindings.V23_DB)).primary_seen,50)
  assert.equal((await worker.scheduled(event,bindings,{})).jobs[0].status,'not_due')
  assert.equal(request.mock.callCount(),1)
})

test('missing or failing private D1 is observable without including the original error', async t => {
  const {request} = setup(t)
  const noRetry = t.mock.fn()
  const broken = {prepare() { throw new Error('unit-secret') }}
  for (const V23_DB of [undefined,broken]) {
    await assert.rejects(worker.scheduled({noRetry},{...env,V23_DB},{}), {
      message:'v23 private storage failure',
    })
  }
  assert.equal(noRetry.mock.callCount(),2)
  assert.equal(request.mock.callCount(),0)
})

test('controller error stops collection before a hidden platform retry is possible', async t => {
  const {bindings,request} = setup(t)
  const event = {noRetry() { throw new Error('unit-secret') }}
  await assert.rejects(worker.scheduled(event,bindings,{}), {message:'v23 scheduled invocation failed'})
  assert.equal(request.mock.callCount(),0)
})
