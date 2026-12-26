import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {Queue} from './queue.mjs'

const job={id:'x',symbol:'AMD',day:'2026-12-24',question:'מה השתנה?',priority:5}
test('restart, concurrent workers, lease recovery, stale and cross-symbol writes',t=>{
  const dir=mkdtempSync(join(tmpdir(),'s3-'))
  const path=join(dir,'test.db')
  const a=new Queue(path), b=new Queue(path)
  t.after(()=>{b.close();rmSync(dir,{recursive:true,force:true})})
  assert.equal(a.enqueue(job),1)
  assert.equal(b.enqueue(job),0)
  assert.throws(()=>b.enqueue({...job,day:'2026-12-23'}),/conflict/)
  const old=a.claim(10,5)
  a.close()
  assert.ok(!b.claim(14))
  const next=b.claim(15)
  assert.throws(()=>b.finish(old,job,16),/lost lease/)
  assert.throws(()=>b.finish(next,{...job,symbol:'NVDA'},16),/mismatch/)
  b.finish(next,job,16)
  assert.deepEqual(b.history('AMD'),[job])
  assert.deepEqual(b.history('NVDA'),[])
  assert.ok(!b.claim())
})
test('priority and historical ordering across late jobs',t=>{
  const q=new Queue(':memory:')
  t.after(()=>q.close())
  const earlier={...job,id:'y',day:'2026-12-23',priority:0}
  q.enqueue(earlier)
  q.enqueue(job)
  q.finish(q.claim(),job)
  q.finish(q.claim(),earlier)
  assert.deepEqual(q.history('AMD'),[job,earlier])
})
test('expired jobs have bounded retries',t=>{
  const q=new Queue(':memory:')
  t.after(()=>q.close())
  q.enqueue(job)
  for(let i=0;i<3;i++) assert.equal(q.claim(i,1).attempts,i+1)
  assert.ok(!q.claim(3))
  assert.equal(q.get(job.id).state,'failed')
})
