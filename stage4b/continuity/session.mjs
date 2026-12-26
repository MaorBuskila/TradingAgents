// Historical Dev only. Each market close advances a simulated New York execution day.
// All sessions share one ledger, with separate private checkpoints per session.
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {createHash,randomUUID} from 'node:crypto'
import {join} from 'node:path'
import {readFileSync,writeFileSync,renameSync,existsSync,mkdirSync} from 'node:fs'
import {ledger,rank,select} from '../../stage4a/daily.mjs'
import {live} from '../../stage4a/live.mjs'
import {brief} from '../brief.mjs'
import {portfolio} from './portfolio.mjs'
import {refreshSEC} from './sec.mjs'

export function windowAt(rows,day){
  const panel=rows.map(r=>({...r,events:[],bars:r.bars.filter(b=>b.day<=day).slice(-300)}))
  assert.equal(rank(panel)[0].day,day,'missing close')
  return panel
}
export async function refreshSources({rows,cutoff,history,readPortfolio,read,search,registry}){
  const day=cutoff.slice(0,10)
  const account=await portfolio(readPortfolio,cutoff)
  const ranked=rank(windowAt(rows,day))
  const last=new Map()
  for(const {symbol,session} of history){
    assert(session<day,'future history')
    if((last.get(symbol)||'')<session)last.set(symbol,session)
  }
  const selected=select(ranked,account.holdings,[],last)
  const filings=Object.fromEntries(await Promise.all(selected.map(async symbol=>
    [symbol,await refreshSEC({symbol,cik:registry[symbol],day,read,search})])))
  return {cutoff,account,filings,refreshedAt:new Date().toISOString()}
}
const readJSON=p=>JSON.parse(readFileSync(p))
function atomic(p,value){
  const tmp=p+'.'+randomUUID()
  writeFileSync(tmp,value,{mode:0o600,flag:'wx'})
  renameSync(tmp,p)
}
export async function session({dir,rows,source,choose}){
  const {cutoff,account,filings,refreshedAt}=source, day=cutoff.slice(0,10)
  assert(Number.isFinite(Date.parse(cutoff))&&Date.parse(cutoff)<=Date.now()&&
    Date.parse(account.effectiveAt)<=Date.parse(cutoff),'future snapshot')
  const panel=windowAt(rows,day)
  const {holdings}=account
  const issuers=Object.fromEntries(Object.entries(filings).map(([s,{fact}])=>{
    assert(fact.period<fact.filed&&fact.filed<day,'filing cutoff')
    return [s,fact.cik]
  }))
  const folder=join(dir,day)
  mkdirSync(folder,{recursive:true,mode:0o700})
  const path=join(dir,'historical.sqlite')
  const jobs=ledger(path,issuers)
  const db=new DatabaseSync(path)
  db.exec('PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS snapshots(day TEXT PRIMARY KEY, identity TEXT)')
  const identity=createHash('sha256').update(JSON.stringify([cutoff,account,Object.keys(filings).sort().map(s=>[s,filings[s].fact]),rank(panel)])).digest('hex')
  const options={rows:panel,holdings,now:day}
  let dispatched=0,resumed=0
  try{
    // Serialize selection and restoration across processes. SQLite releases this
    // independent lock on process death, so checkpoints survive host restarts.
    const lock=new DatabaseSync(join(dir,'guard.sqlite'))
    try{
      // Separate processes can resume the same close. The guard has its own
      // connection, so the ledger's busy timeout does not apply here.
      lock.exec('PRAGMA busy_timeout=30000; BEGIN IMMEDIATE')
      const frozen=db.prepare('SELECT identity FROM snapshots WHERE day=?').get(day)
      if(frozen)assert.equal(frozen.identity,identity,'changed source snapshot')
      else{
        assert(!db.prepare('SELECT 1 FROM jobs WHERE session>=? OR state!=?').get(day,'done'),'session out of order or incomplete')
        const last=new Map(db.prepare('SELECT symbol,max(session) d FROM jobs GROUP BY symbol').all().map(x=>[x.symbol,x.d]))
        assert.deepEqual(select(rank(panel),holdings,[],last).sort(),Object.keys(filings).sort(),'selection mismatch')
        db.prepare('INSERT INTO snapshots VALUES(?,?)').run(day,identity)
      }
      const plan=await jobs.run(options)
      const saved=[]
      const checkpoint=s=>join(folder,s+'.json')
      async function advance(symbol,state){
        const row=panel.find(x=>x.symbol===symbol)
        const {fact,via}=filings[symbol]
        const question='כיצד משתלבים נתוני ההכנסות, המחיר והסיכון עד '+day+' ומה כדאי לבדוק בהמשך?'
        const result=await live({row,fact,question,state,limitations:[via+' · Historical Dev session '+day],
          choose:context=>choose(context),save:async st=>atomic(checkpoint(symbol),JSON.stringify(st))})
        return result.report??null
      }
      for(const s of plan.selected){
        if(plan.reports.some(r=>r.symbol===s))continue
        if(existsSync(checkpoint(s))){
          resumed++
          const r=await advance(s,readJSON(checkpoint(s)))
          if(r)saved.push(r)
        }
      }
      const model=await jobs.run({...options,saved,research:async({symbol})=>{
        dispatched++
        return advance(symbol)
      }})
      const html=join(folder,'brief.html')
      if(model.reports.length===5&&!existsSync(html)){
        const output=brief(model,holdings,{generatedAt:new Date(),refreshedAt,portfolioAsOf:account.effectiveAt,reused:false})
        atomic(html,output.replace('<h1>תדריך בוקר</h1>','<h1>תדריך בוקר · בדיקה היסטורית</h1>'))
      }
      return {day,selected:model.selected,count:model.reports.length,dispatched,resumed}
    }finally{lock.close()}
  }finally{db.close();jobs.close()}
}

// End-to-end host entry. Refresh every session, including retries. The coordinator
// supplies the exchange calendar (including early closes), readers and private CIK map.
export async function runClose({dir,cutoff,refreshPanel,choose,...readers}){
  const rows=await refreshPanel(cutoff)
  const day=cutoff.slice(0,10)
  const panel=windowAt(rows,day)
  const dbPath=join(dir,'historical.sqlite')
  let history=[]
  if(existsSync(dbPath)){
    const db=new DatabaseSync(dbPath,{readOnly:true})
    try{
      history=db.prepare("SELECT symbol,session FROM jobs WHERE session<? AND state='done'").all(day)
      const previous=db.prepare('SELECT max(session) AS day FROM batches WHERE session<?').get(day).day
      if(previous)assert(panel.every(r=>r.bars.at(-2).day===previous),'missing intermediate session')
    }finally{db.close()}
  }
  const source=await refreshSources({...readers,rows,cutoff,history})
  const result=await session({dir,rows,source,choose})
  return {result,source}
}
