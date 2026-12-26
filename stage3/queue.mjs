// Adapted from stage2/queue.mjs. Jobs are immutable requests against one
// snapshot. Callers include the snapshot digest in id. Only read-only work
// may be retried. S3 uses its own table even in a shared development DB.
import { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'

export class Queue {
  constructor(path) {
    this.db = new DatabaseSync(path)
    this.db.exec(`PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS s3_jobs(
        id TEXT PRIMARY KEY, symbol TEXT NOT NULL, day TEXT NOT NULL,
        question TEXT NOT NULL, priority REAL NOT NULL, state TEXT DEFAULT 'ready',
        token TEXT, until INTEGER DEFAULT 0, attempts INTEGER DEFAULT 0,
        report TEXT, finished INTEGER);
      CREATE INDEX IF NOT EXISTS s3_history ON s3_jobs(symbol,day,finished)`)
  }
  close() { this.db.close() }
  get(id) { return this.db.prepare('SELECT * FROM s3_jobs WHERE id=?').get(id) }
  enqueue({id,symbol,day,question,priority=0}) {
    if (typeof id !== 'string' || !id.trim() || id.length>512 ||
        typeof symbol !== 'string' || !/^[A-Z]{1,6}$/.test(symbol) ||
        typeof day !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(day) ||
        !Number.isFinite(Date.parse(day)) || new Date(day).toISOString().slice(0,10)!==day ||
        typeof question !== 'string' || !question.trim() || question.length>512 ||
        !Number.isFinite(priority)) throw Error('bad request')
    const result=this.db.prepare(`INSERT INTO s3_jobs(id,symbol,day,question,priority)
      VALUES(?,?,?,?,?) ON CONFLICT(id) DO NOTHING`).run(id,symbol,day,question,priority)
    const row=this.get(id)
    if(row.symbol!==symbol || row.question!==question || row.day!==day)
      throw Error('request ID conflict')
    return result.changes
  }
  claim(now=Date.now(),lease=60000) {
    if(!Number.isSafeInteger(now)||!Number.isSafeInteger(lease)||lease<=0)
      throw Error('invalid lease')
    this.db.prepare(`UPDATE s3_jobs SET state='failed',token=NULL
      WHERE state='busy' AND until<=? AND attempts>=3`).run(now)
    return this.db.prepare(`UPDATE s3_jobs SET token=?,until=?,state='busy',attempts=attempts+1
      WHERE id=(SELECT id FROM s3_jobs WHERE state='ready' OR
        (state='busy' AND until<=? AND attempts<3)
        ORDER BY priority DESC,attempts,rowid LIMIT 1) RETURNING *`)
      .get(randomUUID(),now+lease,now)
  }
  finish(job,report,now=Date.now()) {
    if(report?.symbol!==job.symbol || (report.day!==undefined && report.day!==job.day) ||
       (report.question!==undefined && report.question!==job.question)) throw Error('report mismatch')
    const result=this.db.prepare(`UPDATE s3_jobs SET report=?,state='done',token=NULL,
      finished=(SELECT coalesce(max(finished),0)+1 FROM s3_jobs)
      WHERE id=? AND token=? AND state='busy' AND until>? AND symbol=? AND day=? AND question=?`)
      .run(JSON.stringify(report),job.id,job.token,now,job.symbol,job.day,job.question)
    if(!result.changes) throw Error('lost lease')
  }
  history(symbol) {
    return this.db.prepare(`SELECT report FROM s3_jobs WHERE symbol=? AND state='done'
      ORDER BY day DESC,finished DESC`).all(symbol).map(row=>JSON.parse(row.report))
  }
}
