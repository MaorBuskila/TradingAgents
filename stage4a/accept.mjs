import assert from 'node:assert/strict'
import {readFileSync,readdirSync,mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {ledger,rank,select} from './daily.mjs'
import {replay} from './replay.mjs'
import {validate} from './reports.mjs'
import {page} from './ui.mjs'

const [dir,archive]=process.argv.slice(2)
const read=f=>JSON.parse(readFileSync(f))
const rows=readdirSync(dir).filter(f=>/^[A-Z]+\.json$/.test(f)).sort().map(f=>read(join(dir,f)))
const ranked=rank(rows), top=ranked.map(r=>r.symbol), day=ranked[0].day
const saved=read(archive)
assert.deepEqual(saved.map(r=>r.symbol).sort(),top.slice(0,5).sort())
const held=top.slice(12,15)
const last=new Map([[top[2],day]])
assert.deepEqual(select(ranked,held,[],last),[...held.slice(0,2),top[0],top[1],top[3]])
assert.throws(()=>select(ranked,[],top.slice(0,6)))
assert.throws(()=>rank(rows.slice(1)))
assert.throws(()=>rank([...rows.slice(1),rows[1]]))
const temp=mkdtempSync(join(tmpdir(),'s4a-'))
const db=()=>ledger(join(temp,'daily.sqlite'))
const calls=[]
const research=async({symbol,bars,budget})=>{
  calls.push(symbol)
  assert.deepEqual(budget,{ai_credits:0,data_credits:0})
  return replay(saved.find(r=>r.symbol===symbol),bars)
}
try{
  const a=db(),b=db()
  await Promise.all([a.run({rows,research}),b.run({rows,research})])
  a.close();b.close()
  const c=db()
  const model=await c.run({rows,research,holdings:held})
  assert.equal(model.reports.length,5)
  assert.deepEqual(calls.sort(),top.slice(0,5).sort())
  assert.deepEqual(model,await c.run({rows,saved}))
  assert(page(model).includes('id="model"'))
  const changed=structuredClone(rows)
  changed[0].bars[0].volume++
  await assert.rejects(c.run({rows:changed,research}),/changed session/)
  const previous=structuredClone(rows)
  for(const r of previous) {
    r.bars.pop()
    r.bars.unshift({...r.bars[0],day:'2000-01-03'})
  }
  await assert.rejects(c.run({rows:previous,research}),/UNIQUE/)
  assert.equal(calls.length,5)
  c.close()
  const interrupted=ledger(join(temp,'lost.sqlite'))
  let attempts=0
  await assert.rejects(interrupted.run({rows,research:async()=>{attempts++;throw Error('lost')}}),/lost/)
  const partial=await interrupted.run({rows,research:async({symbol})=>{
    attempts++
    return saved.find(r=>r.symbol===symbol)
  }})
  assert.equal(partial.reports.length,4)
  assert.equal(attempts,5)
  assert.equal((await interrupted.run({rows,saved})).reports.length,5)
  interrupted.close()
  for(const r of saved){
    for(const corrupt of [x=>x.usage.ai_credits++,x=>x.usage.data_credits++,x=>x.day='2000-01-01',
      x=>x.trace.pop(),x=>x.summary='[e999]',x=>x.trading_approved=true,
      x=>x.evidence[x.trace.findIndex(t=>t.name==='close')].value++,
      x=>x.evidence.find(e=>e.source.startsWith('https:')).source='https://example.org/']){
      const bad=structuredClone(r)
      corrupt(bad)
      assert.throws(()=>validate(bad,r.symbol,day,rows.find(x=>x.symbol===r.symbol).bars))
    }
  }
  console.log({day,rows:rows.length,engineReplays:calls.length,turns:saved.reduce((n,r)=>n+r.trace.length,0),
    repeatDispatches:0,invalidRejected:40,recovered:true})
} finally{rmSync(temp,{recursive:true,force:true})}
