import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {approved,stockReview} from '../../lib/morning14/review.mjs'
import {ROLES} from '../../lib/alpaca/agents.mjs'

const asOf='2026-12-24T17:26:32Z',day='2026-12-23'
const a={symbol:'NVDA',observedAt:asOf,reports:ROLES.map(id=>({id,label:id,body:id}))}
const snapshot={day,selected:'NVDA',gate:'Wait',trading_approved:false,analysis:a}
function fixture(record=snapshot){
  const sql=new DatabaseSync(':memory:')
  sql.exec('CREATE TABLE ta_morning14(day TEXT PRIMARY KEY,digest TEXT,snapshot TEXT)')
  sql.prepare('INSERT INTO ta_morning14 VALUES(?,?,?)').run(day,approved,JSON.stringify(record))
  const db={prepare(q){
    assert.match(q,/^SELECT /)
    return {bind:(...params)=>({first:()=>sql.prepare(q).get(...params)})}
  }}
  return {db,sql}
}
test('returns full stored NVDA review on a later session; AMD/MSFT get null',async()=>{
  const {db,sql}=fixture()
  const result=await stockReview(db,'NVDA',Date.parse('2026-12-28T22:00:00Z'))
  assert.deepEqual(result,{symbol:'NVDA',day,gate:'Wait',trading_approved:false,analysis:a})
  for(const ticker of ['AMD','MSFT'])assert.equal(await stockReview(db,ticker),null)
  assert.equal(sql.prepare('SELECT count(*) AS n FROM ta_morning14').get().n,1)
})
test('reject invalid query, future observation, wrong symbol and incomplete role output',async()=>{
  const {db}=fixture()
  await assert.rejects(()=>stockReview(db,'UNKNOWN'))
  await assert.rejects(()=>stockReview(db,'NVDA',Date.parse(asOf)-1))
  await assert.rejects(()=>stockReview(fixture({...snapshot,selected:'AMD'}).db,'NVDA'))
  await assert.rejects(()=>stockReview(fixture({...snapshot,analysis:{...a,reports:a.reports.slice(1)}}).db,'NVDA'))
})
