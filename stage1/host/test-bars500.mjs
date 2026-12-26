import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {research500} from './bars500.mjs'

const run='bars-test',question='Assess historical risk'
const bars=Array.from({length:500},(_,j)=>({day:new Date(Date.UTC(2024,0,j+1)).toISOString().slice(0,10),
  open:101,high:103,low:100,close:102,volume:15000}))
const priceId=createHash('sha256').update(JSON.stringify(['NVDA','sip','raw',bars])).digest('hex')
const result=value=>({content:[{type:'text',text:JSON.stringify(value)}]})
function fixture(edit=()=>{},run='bars-test'){
  const calls=[]
  let state=run.startsWith('job-')?{run,symbol:'NVDA',question,status:'queued'}:null
  async function getBars(args){
    const {offset}=args
    calls.push(offset)
    assert.deepEqual(args,{symbol:'NVDA',offset,...(offset?{priceId}:{})})
    const page={symbol:'NVDA',priceId,source:'Alpaca SIP',currency:'USD',timeframe:'1Day',basis:'raw',
      priceFinal:false,trading_approved:false,offset,total:500,nextOffset:offset===400?null:offset+100,
      bars:structuredClone(bars.slice(offset,offset+100)),extra:'omitted'}
    if(offset===200)edit(page)
    return result(page)
  }
  async function call({choice_json}){
    const p=JSON.parse(choice_json)
    calls.push(p.op)
    if(p.op==='start500'||p.op==='begin'){
      assert.equal(p.pages.length,5)
      assert.deepEqual(p.pages.flatMap(x=>x.bars),bars)
      assert.ok(!choice_json.includes('omitted'))
      state={symbol:'NVDA',question,mode:'stored500',run,status:'open',revision:0,attempts:0,
        budget:{provider_credits:0,ai_credits:0,max_attempts:18},input_id:'input',
        input:{symbol:'NVDA',priceId,window:500}}
    }
    if(p.op==='step'){
      assert.equal(p.choice.window,500)
      state.attempts++;state.revision++
    }
    return state?result(state):{isError:true,content:[{type:'text',text:'run not found'}]}
  }
  return {run,question,getBars,call,calls,limit:1,choose:()=>({reason:'fixture',choice:{name:'returns_risk',window:500}})}
}
test('pin five pages before a single start and resume without re-reading Dev',async()=>{
  const f=fixture()
  assert.equal((await research500(f)).steps,1)
  assert.deepEqual(f.calls,['read',0,100,200,300,400,'start500','read','step'])
  const resume=await research500({...f,getBars:assert.fail,limit:0})
  assert.equal(resume.state.revision,1)
  await assert.rejects(research500({...f,question:'other'}),/unexpected bars run/)
})
test('fail closed before start on drift, malformed rows and changed content',async()=>{
  for(const edit of [p=>p.priceId='0'.repeat(64),p=>p.offset=300,p=>p.nextOffset=null,p=>p.symbol='AMD',
    p=>p.bars.pop(),p=>p.bars[0].day=bars[199].day,p=>p.bars[0].close=104,p=>p.bars[0].volume++,p=>p.priceFinal=true]){
    const f=fixture(edit)
    await assert.rejects(research500(f),/Alpaca/)
    assert.ok(!f.calls.includes('start500'))
  }
})
test('read after a lost start response and reject changed input',async()=>{
  const f=fixture()
  const call=async args=>{
    const r=await f.call(args)
    if(JSON.parse(args.choice_json).op==='start500')throw Error('lost')
    return r
  }
  assert.equal((await research500({...f,call})).steps,1)
  assert.equal(f.calls.filter(x=>x==='start500').length,1)
  const g=fixture()
  await assert.rejects(research500({...g,call:async args=>{
    const r=await g.call(args)
    return r.isError?r:result({...JSON.parse(r.content[0].text),input:{priceId:'0'.repeat(64),symbol:'NVDA',window:500}})
  }}),/unexpected bars input/)
})
test('queued host begins once and resumes the same job',async()=>{
 const f=fixture(undefined,'job-test')
 await assert.rejects(research500({...f,question:'other'}),/unknown queue/)
 assert.equal((await research500(f)).steps,1)
 assert.deepEqual(f.calls,['read','read',0,100,200,300,400,'begin','read','step'])
 assert.equal((await research500({...f,getBars:assert.fail,limit:0})).state.revision,1)
})
