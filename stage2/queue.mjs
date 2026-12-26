import { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'

// A request ID represents a single snapshot and question. External operations
// must be read-only. Only the owner of a current lease can publish a result.
export class Queue {
  constructor(file) {
    this.db = new DatabaseSync(file)
    this.db.exec(`PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS jobs(
        id TEXT PRIMARY KEY, symbol TEXT NOT NULL, question TEXT NOT NULL,
        state TEXT DEFAULT 'ready', token TEXT, until INTEGER DEFAULT 0,
        attempts INTEGER DEFAULT 0, snapshot TEXT, history TEXT DEFAULT '[]', report TEXT, error TEXT)`)
  }
  close(){ this.db.close() }
  get(id){ return this.db.prepare('SELECT * FROM jobs WHERE id=?').get(id) }
  add(id,symbol,question){
    if(typeof id !== 'string'||!/^[\w.-]{1,120}$/.test(id)||
       typeof symbol !== 'string'||!/^[A-Z]{1,6}$/.test(symbol)||
       typeof question !== 'string'||!question.trim()||question.length>512) throw Error('bad request')
    const result=this.db.prepare('INSERT OR IGNORE INTO jobs(id,symbol,question) VALUES(?,?,?)').run(id,symbol,question)
    const row=this.get(id)
    if(row.symbol!==symbol||row.question!==question) throw Error('request ID conflict')
    return result.changes
  }
  take(now=Date.now(),lease=60000,ids=null){
    const scope=JSON.stringify(ids)
    this.db.prepare("UPDATE jobs SET state='failed',error='lease expired' WHERE state='busy' AND until<=? AND attempts>=3 AND (?='null' OR id IN (SELECT value FROM json_each(?)))").run(now,scope,scope)
    return this.db.prepare(`UPDATE jobs SET token=?,until=?,state='busy',attempts=attempts+1
      WHERE id=(SELECT id FROM jobs WHERE (state='ready' OR (state='busy' AND until<=?)) AND (?='null' OR id IN (SELECT value FROM json_each(?)))
        ORDER BY attempts,rowid LIMIT 1) RETURNING *`).get(randomUUID(),now+lease,now,scope,scope)
  }
  save(job,patch,args,now=Date.now()){
    if(!this.db.prepare("UPDATE jobs SET "+patch+" WHERE id=? AND token=? AND state='busy' AND until>?")
      .run(...args,job.id,job.token,now).changes) throw Error('lost lease')
  }
  async drain(load,run,ids=null){
    for(let job;(job=this.take(Date.now(),60000,ids));){
      try {
        const input=job.snapshot? JSON.parse(job.snapshot):await load(job.symbol)
        if(input.symbol!==job.symbol) throw Error('input mismatch')
        if(!job.snapshot)this.save(job,'snapshot=?',[JSON.stringify(input)])
        // Reconstruct the engine from previously accepted, zero-cost steps.
        // Compare evidence before using a saved decision after a restart.
        const history=JSON.parse(job.history)
        let i=0, pending
        const resume=choose=>async context=>{
          if(pending){
            history.push(pending)
            this.save(job,'history=?,until=?',[JSON.stringify(history),Date.now()+60000])
            i++
            pending=null
          }
          const key=JSON.stringify([context.available,context.specialists,context.evidence])
          if(i<history.length){
            const prior=history[i++]
            if(prior.key!==key)throw Error('evidence changed during resume')
            return prior.choice
          }
          const choice=await choose(context)
          pending={key,choice}
          return choice
        }
        const r=await run(structuredClone(input),job.question,resume)
        if(r.symbol!==job.symbol||r.question!==job.question||!r.evidence?.length||
          r.trading_approved!==false||r.usage?.ai_credits!==0||r.usage?.data_credits!==0||
          (r.usage.provider_credits??0)!==0)throw Error('unsafe report')
        this.save(job,"state='done',report=?,error=NULL",[JSON.stringify(r)])
      } catch(e) {
        try {this.save(job,'state=?,error=?',[job.attempts<3?'ready':'failed',String(e.message).slice(0,200)])}
        catch(err){if(err.message!=='lost lease') throw err}
      }
    }
  }
}
