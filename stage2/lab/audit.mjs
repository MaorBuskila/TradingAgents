// Check the five reports read back via MCP against the exact deployed inputs.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {research} from '../engine.mjs'
const read=path=>JSON.parse(readFileSync(path,'utf8'))
const inputs=read(process.argv[2]),reports=read(process.argv[3])
assert.equal(reports.length,5)
assert.equal(new Set(reports.map(r=>r.symbol)).size,5)
for(const r of reports){
 const input=inputs.find(x=>x.symbol===r.symbol)
 assert.equal(r.day,input.day)
 assert.equal(r.engine,'createEngine')
 assert.equal(r.mode,'host')
 assert.equal(r.trading_approved,false)
 assert.deepEqual(r.usage,{ai_credits:0,data_credits:0})
 assert.ok(r.evidence.length&&r.trace.length===r.evidence.length+1)
 assert.equal(r.trace.at(-1).name,'finish')
 const calc=await research(input,r.question)
 for(const [i,e] of r.evidence.entries()){
  const t=r.trace[i]
  assert.ok(t.reason.trim()&&e.id==='e'+(i+1)&&r.summary.includes('['+e.id+']'))
  if(t.name==='delegate'){
   assert.equal(e.source,'host: '+t.agent)
   assert.deepEqual(e.refs,r.evidence.slice(0,i).map(x=>x.id))
   assert.ok(e.refs.every(id=>e.value.includes('['+id+']')))
  } else {
   const fact=calc.evidence[calc.trace.findIndex(x=>x.name===t.name)]
   assert.ok(fact&&fact.value===e.value&&fact.expression===e.expression)
   assert.equal(e.source,fact.source)
   assert.equal(e.day,fact.day)
   assert.equal(e.unit,fact.unit)
  }
 }
 console.log(r.symbol,r.trace.map(t=>t.agent||t.name).join(' '),r.evidence.length)
}
