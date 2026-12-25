// Offline review of the P027 recording. This does not execute the engine.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {isDeepStrictEqual} from 'node:util'

// Pin the reviewed baseline from f0bfed99, independent of JSON spacing and key order.
// A matching edit on both sides must not silently pass the paired comparison.
function ordered(_, value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]]))
}

export function recorded(path = new URL('../p027/results.json', import.meta.url)) {
  return JSON.parse(readFileSync(path, 'utf8'))
}

export function validateReplay(record) {
  assert.deepEqual(Object.keys(record).sort(), ['after', 'before'])
  const {before, after} = record
  const digest = createHash('sha256').update(JSON.stringify(before, ordered)).digest('hex')
  assert.equal(digest, '5b8d36b53fdbb5f4c57d619691e84645d9128d4466d9b1e34151da3ffb1fb18e',
    'P027 baseline differs from the reviewed snapshot')

  // Build the entire permitted output, including rendered evidence.
  const expected = structuredClone(before)
  const risk = expected.geometricRisk
  assert.equal(risk.payload.results[0].volatility_pct, 0)
  risk.payload.results[0].sharpe = null
  risk.answer = risk.answer.replace(/^- Sharpe ratio .*\n/m, '')

  const correlation = expected.geometricCorrelation
  correlation.payload.matrix = [[null, null], [null, null]]
  correlation.answer = correlation.answer.replace('[[1,1],[1,1]]', '[[null,null],[null,null]]')

  expected.infinite = {state: 'gap', reason: 'no close for 2025-01-08'}
  delete expected.overflowTarget.analyst.target_high_price
  expected.overflowTarget.unavailable = ['analyst.target_high_price: non-finite price omitted']
  expected.weights = [1/3, 1/3, 1/3]

  assert.deepEqual(Object.keys(after).sort(), Object.keys(expected).sort())
  const changed = []
  for (const key of Object.keys(expected)) {
    assert.deepEqual(after[key], expected[key], 'Unexpected P027 output for ' + key)
    if (!isDeepStrictEqual(before[key], after[key])) changed.push(key)
  }
  const paired = Object.keys(expected).length
  return {paired, unchanged: paired - changed.length, changed: changed.sort()}
}

if (import.meta.main) console.log(JSON.stringify(validateReplay(recorded(process.argv[2]))))
