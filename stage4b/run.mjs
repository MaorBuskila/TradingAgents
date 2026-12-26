// Single-writer private Dev host. Prices come from pinned, read-only Dev snapshots.
import assert from 'node:assert/strict'
import {readFileSync,readdirSync,writeFileSync,renameSync,existsSync,unlinkSync} from 'node:fs'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {DatabaseSync} from 'node:sqlite'
import {spawnSync} from 'node:child_process'
import {ledger,rank} from '../stage4a/daily.mjs'
import {brief} from './brief.mjs'

process.umask(0o077)
const [panel,work,mode]=process.argv.slice(2)
assert(['historical','current'].includes(mode))
const read=f=>JSON.parse(readFileSync(f))
const path=f=>join(work,f)
const {holdings,history,jobs}=read(path('config.json'))
const rows=readdirSync(panel).filter(f=>/^[A-Z]+\.json$/.test(f)).sort().map(f=>{
  const row=read(join(panel,f))
  assert(f===row.symbol+'.json')
  return row
})
const refresh=read(path('refresh.json'))
const {day}=rank(rows)[0]
assert.equal(day,refresh.day)
assert(/^\d{4}-\d\d-\d\d$/.test(refresh.portfolioAsOf)&&refresh.portfolioAsOf<=day,'portfolio lookahead')
assert(history.every(x=>x.day<=day),'history lookahead')
assert(Date.parse(refresh.at)<=Date.now() && Date.now()-Date.parse(refresh.at)<3600000,'expired refresh')
assert(rows.every(r=>r.priceId===refresh.ids[r.symbol]),'snapshot changed')
assert((mode==='historical')===!!refresh.historical,'wrong lane')
const dbfile=path('host.sqlite')
if(mode==='current'){
  assert(existsSync(dbfile),'current session requires shared ledger')
  const inspection=new DatabaseSync(dbfile,{readOnly:true})
  try{
    assert.equal(inspection.prepare("SELECT count(*) AS n FROM jobs WHERE session=? AND state='done'").get(day).n,5,'incomplete current session')
  }finally{inspection.close()}
}
const lock=path('writer.lock')
writeFileSync(lock,String(process.pid),{flag:'wx'})
try{
  const issuers=Object.fromEntries(Object.entries(jobs).map(([s,v])=>[s,v.fact.cik]))
  const readModel=async()=>{
    const db=ledger(dbfile,issuers)
    try{return await db.run({rows,holdings,history})}finally{db.close()}
  }
  let model=await readModel()
  const reused=model.reports.length===5
  if(!reused){
    assert.equal(mode,'historical','current mode is reuse-only until promotion')
    const batch=fileURLToPath(new URL('../stage4a/batch.mjs',import.meta.url))
    const p=spawnSync(process.execPath,[batch,panel,work],{stdio:'inherit'})
    assert.equal(p.status,0,'host failed')
    model=await readModel()
  }
  const {reports,selected}=model
  console.log({day,coverage:rows.length,selected,complete:reports.length,reused})
  if(reports.length===5){
    const html=brief(model,holdings,{generatedAt:new Date(),refreshedAt:refresh.at,portfolioAsOf:refresh.portfolioAsOf,reused})
    const out=mode==='historical'?html.replace('<h1>תדריך בוקר</h1>','<h1>תדריך בוקר · בדיקה היסטורית</h1>'):html
    // Retain the first completed artifact. A duplicate delivery must not
    // overwrite its timestamp or label new research as a cache hit.
    const output=path('brief.html')
    if(mode==='historical' && reused && existsSync(output)){
      const stored=readFileSync(output,'utf8')
      const payload=s=>JSON.parse(s.split('id="model">')[1].split('</script>')[0])
      assert.deepEqual(payload(stored),payload(out),'archived brief conflict')
    }else{
      writeFileSync(path('brief.tmp'),out)
      renameSync(path('brief.tmp'),output)
    }
    console.log({turns:reports.reduce((n,r)=>n+r.report.trace.length,0),credits:0})
  }else process.exitCode=2
}finally{unlinkSync(lock)}
