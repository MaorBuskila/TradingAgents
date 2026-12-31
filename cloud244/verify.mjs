import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import {project} from './contract.mjs'
import {advance} from './engine/advance.mjs'
import input from './input.json' with {type:'json'}
const state=JSON.parse(readFileSync(new URL('./result.json',import.meta.url)))
assert.deepEqual(state.input,input)
assert.equal(state.status,'completed')
assert.equal(state.history.length,state.revision)
assert.equal(state.attempts<=12,true)
assert.equal(state.attempts>=state.revision,true)
assert.equal(state.evidence_count,state.history.length-1)
assert.deepEqual(state.envelope,project(state))
let saved=null
for(const [i,t] of state.history.entries()){
 const r=await advance(saved,i?'Continue research using saved evidence.':state.objective+JSON.stringify(input),t.choice)
 assert.equal(r.answer,t.answer)
 saved=JSON.parse(JSON.stringify({checkpoint:r.checkpoint,rows:r.rows}))
}
assert.equal(saved.rows.length,state.evidence_count)
console.log('Replay matched',state.revision,'turns and',saved.rows.length,'evidence records')
