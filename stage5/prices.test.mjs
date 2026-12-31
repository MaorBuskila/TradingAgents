import {test} from 'node:test'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import {inspectPrices} from './prices.mjs'
test('standalone price check exactly tracks INT-030',()=>{
  const original = readFileSync(new URL('../integration/p030/data.mjs',import.meta.url),'utf8')
  assert.equal(readFileSync(new URL('./prices.mjs',import.meta.url),'utf8').trim(),
    original.slice(original.indexOf('const day ='),original.indexOf('const blocked=')).trim())
})
test('no raw bar can be used for settlement',()=>{
  const row={symbol:'EX',source:'sample',currency:'USD',basis:'raw',bars:[{day:'2026-12-22',close:1,final:true}]}
  assert.deepEqual(inspectPrices(row,'EX','2026-12-22'),{eligible:false,reasons:['unverified_basis']})
})
