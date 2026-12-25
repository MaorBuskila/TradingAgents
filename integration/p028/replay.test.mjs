import test from 'node:test'
import assert from 'node:assert/strict'
import {recorded, validateReplay} from './replay.mjs'

const original = recorded(process.env.P027_RECORD)
test('reviewed P027 snapshot has exactly the five intended differences', () => {
  assert.deepEqual(validateReplay(original), {
    paired: 14, unchanged: 9,
    changed: ['geometricCorrelation', 'geometricRisk', 'infinite', 'overflowTarget', 'weights']
  })
})

for (const [name, mutate] of [
  ['same corruption on both sides', ({before, after}) => { before.finite.raw = after.finite.raw = 0 }],
  ['omitted pair', ({before, after}) => { delete before.tiny; delete after.tiny }],
  ['extra case', ({after}) => { after.extra = {} }],
  ['altered provenance', ({after}) => { after.geometricRisk.provenance.as_of = '2025-06-19' }],
  ['stale rendered Sharpe', ({before, after}) => { after.geometricRisk.answer = before.geometricRisk.answer }],
  ['unrelated risk change', ({after}) => { after.geometricRisk.payload.results[0].returns-- }],
  ['wrong matrix', ({after}) => { after.geometricCorrelation.payload.matrix[1][1] = 1 }],
  ['gap retaining return', ({after}) => { after.infinite.raw = 'Infinity' }],
  ['lost analyst warning', ({after}) => { after.overflowTarget.unavailable = [] }],
  ['weight cap breach', ({before, after}) => { after.weights = before.weights }],
  ['benchmark drift', ({after}) => { after.finite.benchmark = 'QQQ' }]
]) {
  test('rejects ' + name, () => {
    const copy = structuredClone(original)
    mutate(copy)
    assert.throws(() => validateReplay(copy), assert.AssertionError)
  })
}
