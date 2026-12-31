import test from 'node:test'
import assert from 'node:assert/strict'
import {advance} from './advance.mjs'

test('original engine restores evidence between host calls and accepts an unconstrained conclusion', async () => {
  const first = await advance(null, 'Add', {name:'calc', args:{expression:'3+4',values:{}}})
  assert.match(first.answer, /value: 7\b/)
  const saved = JSON.parse(JSON.stringify({checkpoint:first.checkpoint,rows:first.rows}))
  const second = await advance(saved, 'Double the value', {name:'calc',
    args:{expression:'x*2',values:{x:{ref:'e1',path:'value'}}}})
  assert.match(second.answer, /value: 14\b/)
  const text = 'Doubling the sum [e1] gives 14 [e2].'
  const last = await advance(JSON.parse(JSON.stringify(second)), 'Conclude', {text})
  assert.equal(last.answer,text)
  assert.equal(last.rows.length,2)
})
