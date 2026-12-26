import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {Queue} from './queue.mjs'
import {loadData} from './data.mjs'
import {research} from './engine.mjs'
import {render} from './ui/render.mjs'

const symbols=['NVDA','MSFT','SOFI','TSLA','XOM']
const full=process.env.LAB_ENGINE==='1'
const metrics=(d,q)=>research(d,q,{upstream:full})
test('five reports, isolated failures, duplicate suppression and independent checks', async()=>{
  const q=new Queue(':memory:')
  q.add('bad','AAA','no data')
  for(const s of symbols){
    assert.equal(q.add(s,s,'measure'),1)
    assert.equal(q.add(s,s,'measure'),0)
    assert.throws(()=>q.add(s,s,'changed'))
  }
  await q.drain(loadData,metrics)
  assert.equal(q.get('bad').attempts,3)
  assert.equal(q.get('bad').state,'failed')
  const reports=symbols.map(s=>{
    const row=q.get(s)
    assert.equal(row.state,'done',row.error)
    const {bars,filing}=loadData(s)
    const c=bars.map(b=>b.close), v=c.slice(1).map((x,i)=>100*(x-c[i])/c[i])
    const mean=a=>a.reduce((x,y)=>x+y,0)/a.length
    const sd=Math.sqrt(v.reduce((sum,x)=>sum+(x-mean(v))**2,0)/(v.length-1))
    const expected={close:c.at(-1),return:100*(c.at(-1)/c[0]-1),ma20:mean(c.slice(-20)),
      filing:filing.value,yoy:100*(filing.value/filing.priorYearValue-1),risk:sd}
    const r=JSON.parse(row.report)
    assert.equal(r.evidence.length,6)
    r.evidence.forEach((e,i)=>assert.ok(Math.abs(e.value-expected[r.trace[i].name])<1e-8))
    return r
  })
  assert.equal(render(reports).match(/<article>/g).length,5)
  assert.equal(q.take(),undefined)
  q.close()
})
test('reopen, lease expiry and concurrent stale writer',()=>{
  const dir=mkdtempSync(join(tmpdir(),'s2-'))
  const file=join(dir,'test.sqlite')
  const a=new Queue(file),b=new Queue(file)
  a.add('one','MSFT','test')
  const old=a.take(100,5)
  assert.equal(b.take(104),undefined)
  const current=b.take(105)
  assert.throws(()=>a.save(old,'error=?',['overwrite'],106),/lease/)
  b.save(current,'error=?',['valid'],106)
  a.close();b.close()
  const c=new Queue(file)
  assert.equal(c.get('one').error,'valid')
  c.close();rmSync(dir,{recursive:true})
})
test('interruption replays from stored input without duplicate host choice',async()=>{
  const q=new Queue(':memory:')
  q.add('one','MSFT','price')
  let reads=0,steps=0
  await q.drain(s=>{reads++;return loadData(s)},(input,question,resume)=>research(input,question,{
    upstream:full,choose:resume(({evidence})=>{
      if(!evidence.length){steps++;return {name:'close',reason:'price requested'}}
      if(q.get('one').attempts===1)throw Error('transport interrupted')
      return {name:'finish',reason:'complete'}
    })}))
  assert.equal(q.get('one').state,'done',q.get('one').error)
  assert.deepEqual([reads,steps,q.get('one').attempts],[1,1,2])
  q.close()
})
test('unknown evidence and unexpected spend are rejected',async()=>{
  await assert.rejects(research(loadData('MSFT'),'test',{choose:({evidence})=>evidence.length?
    {name:'finish',reason:'done',summary:'fake [e42]'}:{name:'close',reason:'price'}}),/citations/)
  const q=new Queue(':memory:')
  q.add('cost','MSFT','test')
  await q.drain(loadData,async(d,s)=>({...await research(d,s),usage:{data_credits:1,ai_credits:0}}))
  assert.equal(q.get('cost').state,'failed')
  q.close()
})
test('host batch exercises distinct choices, specialist handoff and cited terminal reports',async()=>{
  const {batch}=await import('./batch.mjs')
  const requests=symbols.map((symbol,i)=>({id:symbol,symbol,question:['trend','close','revenue','risk','growth'][i]}))
  // Host fixture only. No policy is injected into the runtime.
  const choose=({question,evidence,specialists})=>{
    if(!evidence.length)return {name:{trend:'return',close:'close',revenue:'filing',risk:'risk',growth:'yoy'}[question],reason:question}
    if(question==='risk'&&evidence.length===1&&specialists.includes('risk'))
      return {name:'delegate',agent:'risk',reason:'scope',task:'Check scope of variability',report:'Daily dispersion only [e1].'}
    return {name:'finish',reason:'answered'}
  }
  const result=await batch({file:':memory:',requests,choose,upstream:full})
  assert.deepEqual(result.pending,[])
  assert.equal(new Set(result.reports.map(r=>r.trace[0].name)).size,5)
  assert.equal(result.reports[3].evidence.length,full?2:1)
  assert.equal(result.html.match(/<article>/g).length,5)
})
test('a batch cannot claim a different request',async()=>{
  const q=new Queue(':memory:')
  q.add('outside','MSFT','alone')
  q.add('inside','NVDA','inside')
  await q.drain(loadData,(d,s)=>research(d,s),['inside'])
  assert.equal(q.get('outside').attempts,0)
  assert.equal(q.get('inside').state,'done')
  q.close()
})
