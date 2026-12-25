import { advance } from '../../cloud243/engine243.mjs'
import assert from 'node:assert/strict'
const values = Array.from({length:121},(_,i)=>100*1.001**i)
const request = () => ({name:'correlation',args:{series:['A','B'].map(label=>({label,values}))}})
const first = await advance(null,'Check constant growth',request())
assert.equal(first.rows.length,1)
assert.deepEqual(first.rows[0].payload.matrix,[[null,null],[null,null]])
values[60] *= 1+1e-11
const next = await advance(JSON.parse(JSON.stringify(first)),'Check a real small movement',request())
assert.equal(next.rows.length,2)
assert.equal(next.rows[1].payload.matrix[0][1],1)
assert.equal(next.rows[0].payload.matrix[0][1],null)
console.log('PASS engine correlation, restart, original evidence and tiny move')
