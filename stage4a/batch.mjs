import {readFileSync,readdirSync,writeFileSync,existsSync,renameSync} from 'node:fs'
import {join} from 'node:path'
import {ledger,rank,select} from './daily.mjs'
import {live} from './live.mjs'
import {page} from './ui.mjs'
import assert from 'node:assert/strict'

process.umask(0o077)
const [dir,work]=process.argv.slice(2)
const read=p=>JSON.parse(readFileSync(p))
const path=name=>join(work,name)
const write=(name,data)=>{
  writeFileSync(path(name+'.tmp'),data,{flag:'wx'})
  renameSync(path(name+'.tmp'),path(name))
}
const rows=readdirSync(dir).filter(f=>/^[A-Z]+\.json$/.test(f)).sort().map(f=>{
  const row=read(join(dir,f))
  assert(f===row.symbol+'.json')
  return row
})
const {holdings,history,jobs}=read(path('config.json'))
const ranked=rank(rows)
const last=new Map()
for(const r of history)if((last.get(r.symbol)||'')<r.day)last.set(r.symbol,r.day)
const expected=select(ranked,holdings,[],last)
const issuers=Object.fromEntries(Object.entries(jobs).map(([s,j])=>[s,j.fact.cik]))
const db=ledger(path('host.sqlite'),issuers)
try {
  const opts={rows,holdings,history}
  const plan=await db.run(opts)
  assert.deepEqual(Object.keys(jobs).sort(),[...plan.selected].sort(),'issue facts only for frozen plan')
  if(!existsSync(path('plan.json'))){
    write('plan.json',JSON.stringify({session:plan.day,selected:plan.selected,initial:expected}))
  }
  const frozen=read(path('plan.json'))
  assert.equal(frozen.session,plan.day)
  assert.deepEqual(frozen.selected,plan.selected)
  const done=new Set(plan.reports.map(r=>r.symbol))
  const saved=[]
  async function advance(symbol,continued){
    const name=symbol+'.json'
    assert.equal(existsSync(path(name)),continued,'checkpoint mismatch')
    const state=continued?read(path(name)).state:undefined
    const {fact,question,decisions,limitations}=jobs[symbol]
    if(state) assert(decisions.length>=state.revision,'truncated decisions')
    const result=await live({row:rows.find(r=>r.symbol===symbol),fact,question,limitations,state,
      decisions:decisions.slice(state?.revision||0),save:async next=>write(name,JSON.stringify({state:next}))})
    write(name,JSON.stringify(result))
    if(result.report)saved.push(result.report)
  }
  for(const s of plan.selected)if(!done.has(s)&&existsSync(path(s+'.json')))await advance(s,true)
  await db.run({...opts,saved:[...saved],research:async({symbol})=>{
    await advance(symbol,false)
    return saved.find(r=>r.symbol===symbol)??null
  }})
  const result=await db.run({...opts,saved})
  if(result.reports.length===5){
    assert.deepEqual(await db.run({...opts,research:()=>assert.fail('duplicate')}),result)
    write('review.html',page(result))
  }
  console.log({day:plan.day,completed:result.reports.length,remaining:5-result.reports.length})
} finally {db.close()}
