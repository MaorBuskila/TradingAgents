import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {createHash} from 'node:crypto'
import {scan} from '../stage3/scan.mjs'
import {validate,labIssuers} from './reports.mjs'

const digest = x => createHash('sha256').update(JSON.stringify(x)).digest('hex')
const dayNY = () => new Intl.DateTimeFormat('sv-SE',{timeZone:'America/New_York'}).format(new Date())
export function rank(rows) {
  assert.equal(rows.length,50)
  for (const r of rows) {
    assert(r.source==='Alpaca SIP' && r.basis==='raw' && r.currency==='USD' &&
      r.timeframe==='1Day' && r.bars.length===300,'invalid Dev panel')
    assert(r.bars.every((b,i)=>b.day===rows[0].bars[i].day && (!b.symbol || b.symbol===r.symbol)),'mixed panel')
  }
  return scan(rows)
}

// Existing completed jobs consume slots before any new work.
export function select(ranked, holdings=[], completed=[], last=new Map()) {
  const held=new Set(holdings)
  const chosen=new Set(completed)
  assert(chosen.size===completed.length && chosen.size<=5 &&
    completed.every(s=>ranked.some(r=>r.symbol===s)),'invalid completed set')
  const available=()=>ranked.filter(r=>!chosen.has(r.symbol))
  const count=flag=>[...chosen].filter(s=>held.has(s)===flag).length
  function fill(flag,n){
    for(const {symbol} of available()) {
      if(chosen.size>=4 || count(flag)>=n) break
      if(held.has(symbol)===flag) chosen.add(symbol)
    }
  }
  fill(true,2)
  fill(false,2)
  for(const {symbol} of available()) if(chosen.size<4) chosen.add(symbol)
  if(chosen.size<5){
    const pool=available().sort((a,b)=>(last.get(a.symbol)||'').localeCompare(last.get(b.symbol)||''))
    chosen.add(pool[0].symbol)
  }
  return [...chosen]
}

// One durable ledger shared by all Dev invocations. Never hold a write lock during research.
export function ledger(path,issuers=labIssuers) {
  const db=new DatabaseSync(path)
  db.exec(`PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS batches(session TEXT PRIMARY KEY, run_day TEXT UNIQUE, fingerprint TEXT);
    CREATE TABLE IF NOT EXISTS jobs(session TEXT, slot INTEGER CHECK(slot BETWEEN 1 AND 5),
      symbol TEXT, state TEXT, result TEXT, PRIMARY KEY(session,symbol), UNIQUE(session,slot));`)
  const list=db.prepare('SELECT * FROM jobs WHERE session=? ORDER BY slot')
  function reserve(day,runDay,ranked,holdings,completed,hash,history){
    db.exec('BEGIN IMMEDIATE')
    try {
      const prev=db.prepare('SELECT * FROM batches WHERE session=?').get(day)
      if(prev) assert.equal(prev.fingerprint,hash,'changed session snapshot')
      else {
        db.prepare('INSERT INTO batches VALUES(?,?,?)').run(day,runDay,hash)
        const last=new Map(db.prepare("SELECT symbol,max(session) AS d FROM jobs WHERE state='done' GROUP BY symbol").all().map(x=>[x.symbol,x.d]))
        // Prior completed research affects rotation only, never the number of free slots.
        for(const record of history){
          assert(ranked.some(r=>r.symbol===record.symbol) && /^\d{4}-\d\d-\d\d$/.test(record.day) &&
            record.day<=day && new Date(record.day).toISOString().slice(0,10)===record.day,'invalid history')
          if((last.get(record.symbol)||'')<record.day)last.set(record.symbol,record.day)
        }
        select(ranked,holdings,completed,last).forEach((symbol,i)=>
          db.prepare("INSERT INTO jobs VALUES(?,?,?,'ready',NULL)").run(day,i+1,symbol))
      }
      const jobs=list.all(day)
      assert(completed.every(s=>jobs.some(j=>j.symbol===s)),'outside frozen plan')
      db.exec('COMMIT')
      return jobs
    } catch(e){db.exec('ROLLBACK');throw e}
  }
  // A lost response remains claimed. Reconcile from the lab, never retry a model blindly.
  async function run({rows,holdings=[],history=[],saved=[],research,now=dayNY()}){
    const ranked=rank(rows), day=ranked[0].day
    assert(day<=now && /^\d{4}-\d\d-\d\d$/.test(now),'future session')
    const bars=s=>rows.find(x=>x.symbol===s)?.bars
    const known=saved.map(r=>validate(r,r.symbol,day,bars(r.symbol),issuers))
    const hash=digest(ranked.map(r=>[r.symbol,bars(r.symbol),r.score,r.reasons]))
    const jobs=reserve(day,now,ranked,holdings,known.map(r=>r.symbol),hash,history)
    const claim=db.prepare("UPDATE jobs SET state='claimed' WHERE session=? AND symbol=? AND state='ready' AND EXISTS (SELECT 1 FROM batches WHERE session=? AND run_day=?)")
    const finish=db.prepare("UPDATE jobs SET state='done', result=? WHERE session=? AND symbol=? AND state!='done'")
    for(const {symbol,state} of jobs){
      if(state==='done') continue
      let item=known.find(r=>r.symbol===symbol)
      if(!item && research && Object.hasOwn(issuers,symbol) && claim.run(day,symbol,day,now).changes){
        const raw=await research({symbol,day,bars:bars(symbol),budget:{ai_credits:0,data_credits:0}})
        if(raw===null) continue // Checkpoint held by the host until reconciliation.
        item=validate(raw,symbol,day,bars(symbol),issuers)
      }
      if(item) finish.run(JSON.stringify(item.report),day,symbol)
    }
    const reports=list.all(day).filter(j=>j.state==='done').map(j=>validate(JSON.parse(j.result),j.symbol,day,bars(j.symbol),issuers))
    return {day,ranked,reports,selected:jobs.map(j=>j.symbol)}
  }
  return {run,close:()=>db.close()}
}
