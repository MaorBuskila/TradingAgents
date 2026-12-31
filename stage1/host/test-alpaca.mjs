import test from 'node:test'
import assert from 'node:assert/strict'
import {readAlpaca} from './alpaca.mjs'
function sample(){
 const symbol='NVDA',day='2024-12-23',firstDay='2023-01-03',barCount=500
 const source='Alpaca SIP',basis='raw'
 const latest={day,open:100,high:103,low:99,close:102,volume:5000,extra:'discard'}
 const indicators={rsi_14:50,atr:1,macd:-1,macds:-2,macdh:1,close_20_sma:100,
   close_50_sma:101,close_100_sma:102,close_200_sma:103}
 const evidence=[{tool:'get_stock_data',symbol,day,firstDay,count:barCount,latest:{...latest}},
   ...Object.entries(indicators).map(([key,value])=>({tool:'get_indicators',key,value}))]
 return {symbol,source,basis,day,firstDay,barCount,currency:'USD',timeframe:'1Day',latest,indicators,evidence,
   roles:['discard'],trading_approved:false,backtest_eligible:false,price:{priceId:'a'.repeat(64),source,basis,
   latest:{...latest},quality:{status:'ok',issues:[],warnings:[],independentConfirmation:false}}}
}
const result=x=>({content:[{type:'text',text:JSON.stringify(x)}]})
test('reads NVDA once, exposes only whitelisted fields with unconfirmed raw prices',async()=>{
 const x=sample(),calls=[]
 x.indicators.other='discard'
 const out=await readAlpaca(async args=>{calls.push(args);return result(x)})
 assert.deepEqual(calls,[{symbol:'NVDA'}])
 assert.equal(Object.keys(out.indicators).length,9)
 assert.equal(out.priceFinal,false)
 assert.equal(out.trading_approved,false)
 assert.equal(out.latest.close,102)
 assert.doesNotMatch(JSON.stringify(out),/discard|roles|quality|evidence/)
})
test('rejects inconsistent identity, quality, bar evidence and indicators',async()=>{
 for(const edit of [x=>x.symbol='AMD',x=>x.price.source='Other',x=>x.price.priceId='bad',
  x=>x.currency='EUR',x=>x.price.quality.issues.push('stale'),x=>x.firstDay='2023-02-30',
  x=>x.day='2099-01-01',x=>x.barCount=10,x=>x.latest.volume=0,x=>x.latest.high=98,
  x=>x.price.latest.day='2024-12-19',x=>x.evidence[0].latest.close=103,x=>x.indicators.macd=null,
  x=>x.evidence[1].value++,x=>x.indicators.rsi_14=x.evidence[1].value=101,x=>x.trading_approved=true]){
   const x=sample();edit(x)
   await assert.rejects(readAlpaca(async()=>result(x)),/Invalid Alpaca/)
 }
})
test('rejects malformed envelopes without logging payloads',async()=>{
 for(const x of [null,{...result(sample()),isError:true},{content:[{type:'text',text:'bad'}]}])
   await assert.rejects(readAlpaca(async()=>x),/Invalid Alpaca/)
})

import {storedResearch} from './stored.mjs'
function setup(edit=()=>{}){
 const x=sample(),run='cloud-test',question='Reliability?'
 const state={symbol:'NVDA',question,run,status:'open',attempts:0,revision:0,input_id:'pinned',
  budget:{provider_credits:0,ai_credits:0,max_attempts:18},
  input:{symbol:x.symbol,currency:x.currency,timeframe:x.timeframe,source:x.source,basis:x.basis,
     priceId:x.price.priceId,indicatorHistoryCount:x.barCount,indicators:{...x.indicators},
     bars:[{...x.latest}],dataQuality:{expectedDay:x.day,mode:'historical'}}}
 edit(state)
 const calls=[]
 return {run,question,calls,getInputs:async()=>result(x),call:async a=>{
   const p=JSON.parse(a.choice_json)
   calls.push(p.op)
   if(calls.length===1)return {isError:true,content:[{text:'run not found'}]}
   if(p.op==='step'){
     assert.equal(p.revision,0)
     assert.equal(p.choice.name,'returns_risk')
     state.revision++;state.attempts++
   }
   return result(state)
 }}
}
test('expose only matching stored facts to the host without changing lab history',async()=>{
 const f=setup()
 const out=await storedResearch({...f,limit:1,choose:({storedAlpaca:s,input})=>{
   assert.equal(s.independentConfirmation,false)
   assert.equal(s.freshness,'expected session')
   assert.equal(input.dataQuality.mode,'historical')
   assert.equal(s.latest.close,102)
   return {reason:'test',choice:{name:'returns_risk',window:20}}
 }})
 assert.deepEqual(f.calls,['read','start','read','step'])
 assert.equal(out.steps,1)
})
test('a conflict stops before model selection or research writes',async()=>{
 for(const edit of [s=>s.input.priceId='b'.repeat(64),s=>s.input.bars[0].close++,
    s=>s.input.indicators.atr++,s=>s.input.basis='split',s=>s.question='other']){
  const f=setup(edit)
  await assert.rejects(storedResearch({...f,choose:assert.fail}),/unexpected|different|conflicting/)
  assert.deepEqual(f.calls,['read','start'])
 }
})
import {verifyStoredRun} from './stored.mjs'
test('audit needs matching trace, repeated observation, citations and zero usage',async()=>{
 const f=setup()
 await f.call({choice_json:'{"op":"read"}'})
 const state=JSON.parse((await f.call({choice_json:'{"op":"start"}'})).content[0].text)
 const trace=[{revision:1,actor:'manager',choice:{name:'calc'},answer:'[e1] test'},
   {revision:2,actor:'manager',choice:{text:'result [e1]'},answer:'result [e1]'}]
 const decision={summary:'result [e1]',evidence_ids:['e1']}
 Object.assign(state,{status:'completed',revision:2,attempts:2,history:trace,envelope:decision})
 const audit={run_id:f.run,input_id:state.input_id,symbol:'NVDA',status:'completed',
    decision_id:f.run+'.decision',resume:{revision:2},evidence:[{id:'e1'}],decision,
    usage:{ai_credits:0,data_credits:0},trading_approved:false}
 const inspect=async edit=>{
   const items=structuredClone([state,audit,trace,state])
   // Simulate separate network replies.
   const rows=JSON.parse(JSON.stringify(items));edit(rows)
   return verifyStoredRun({...f,call:async a=>{assert.equal(a.action,'read');return result(rows.shift())}})
 }
 assert.equal((await inspect(()=>{})).steps,2)
 for(const edit of [a=>a[0].mode='metrics',a=>a[1].usage.data_credits++,a=>a[2][0].answer='wrong',
    a=>a[1].evidence=[],a=>a[3].revision++,a=>a[1].trading_approved=true])
    await assert.rejects(inspect(edit))
})
