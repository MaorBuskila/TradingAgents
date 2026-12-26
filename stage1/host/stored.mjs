import {readAlpaca} from './alpaca.mjs'
import {drive} from './drive.mjs'

// The summary describes one bar and precomputed indicators. It cannot replace
// an engine history or attest independent feed confirmation.
export function reconcile(snapshot,input){
 const bar=input?.bars?.at(-1)
 if(!bar||input.symbol!=='NVDA'||input.currency!==snapshot.currency||
    input.basis!==snapshot.basis||input.timeframe!==snapshot.timeframe||
    (bar.symbol&&bar.symbol!==snapshot.symbol))throw Error('unexpected price series')
 if(input.source!==snapshot.source||input.priceId!==snapshot.priceId||bar.day!==snapshot.day)
   throw Error('different price snapshot')
 if(!['open','high','low','close','volume'].every(k=>bar[k]===snapshot.latest[k]))
   throw Error('conflicting OHLCV')
 if(input.indicatorHistoryCount!==snapshot.barCount||
    !Object.entries(snapshot.indicators).every(([k,v])=>input.indicators?.[k]===v))
   throw Error('conflicting indicators')
 return {...snapshot,comparison:'same snapshot',independentConfirmation:false,
   freshness:input.dataQuality?.expectedDay===snapshot.day?'expected session':'historical or unknown'}
}

export async function storedResearch({run,question,getInputs,call,choose,delegate,...options}){
 if(!/^[a-z0-9-]{3,32}$/.test(run)||run.startsWith('metrics-')||typeof question!=='string'||
    !question.trim()||question.length>800)throw Error('invalid stored research request')
 const request=(action,op,data={})=>call({action,choice_json:JSON.stringify({stage1:true,run,op,...data})})
 const decode=r=>{
   if(r.isError)throw Error(r.content?.[0]?.text||'MCP failed')
   const state=JSON.parse(r.content[0].text)
   if(state.run!==run||state.symbol!=='NVDA'||state.question!==question||state.mode==='metrics')
     throw Error('unexpected run identity')
   return state
 }
 const first=await request('read','read')
 const absent=first.isError&&first.content[0]?.text==='run not found'
 let state=absent?null:decode(first)
 if(state?.status==='completed')return drive({run,call,inputId:state.input_id,limit:0})
 const snapshot=await readAlpaca(getInputs)
 if(absent||state.status==='collecting')
   state=decode(await request('step','start',{symbol:'NVDA',question}))
 if(state.status!=='open')return {state,steps:0,reason:state.status}
 const stored=reconcile(snapshot,state.input)
 const bind=fn=>fn&&((current)=>fn({...current,storedAlpaca:reconcile(snapshot,current.input)}))
 const result=await drive({...options,run,call,inputId:state.input_id,choose:bind(choose),delegate:bind(delegate)})
 return {...result,stored}
}

// Called after a cloud attempt. No write path. A scheduler record must separately
// link the run to a background task. A completed lab row alone is insufficient.
export async function verifyStoredRun({run,call,getInputs}){
 const inspect=async op=>{
   const r=await call({action:'read',choice_json:JSON.stringify({stage1:true,run,op})})
   if(r.isError)throw Error('lab read failed')
   return JSON.parse(r.content[0].text)
 }
 if(typeof run!=='string'||!/^[a-z0-9-]{3,32}$/.test(run))throw Error('invalid run')
 const first=await inspect('read')
 if(first.run!==run||first.status!=='completed'||first.symbol!=='NVDA'||first.mode==='metrics'||
    run.startsWith('metrics-')||!first.input_id)throw Error('not a completed research run')
 const stored=reconcile(await readAlpaca(getInputs),first.input)
 const audit=await inspect('audit'),trace=await inspect('trace'),last=await inspect('read')
 reconcile(stored,last.input)
 if(!Number.isSafeInteger(first.revision)||first.revision<2||first.attempts<first.revision||
    !Number.isSafeInteger(first.attempts)||first.attempts>18||last.symbol!=='NVDA'||
    JSON.stringify(last.history)!==JSON.stringify(first.history)||
    last.status!=='completed'||last.input_id!==first.input_id||last.run!==run||
    last.revision!==first.revision||last.attempts!==first.attempts||
    audit.run_id!==run||audit.input_id!==first.input_id||audit.symbol!=='NVDA'||
    audit.status!=='completed'||audit.decision_id!==run+'.decision'||audit.resume?.revision!==first.revision||
    !Array.isArray(trace)||trace.length!==first.history.length||trace.length<2||
    !trace.every((x,i)=>x.revision===first.history[i].revision&&x.answer===first.history[i].answer&&x.actor===first.history[i].actor)||
    !trace.some(t=>['returns_risk','calc'].includes(t.choice?.name))||
    !audit.decision?.evidence_ids?.length||!audit.decision.evidence_ids.every(id=>audit.evidence.some(e=>e.id===id))||
    JSON.stringify(first.envelope)!==JSON.stringify(audit.decision)||
    JSON.stringify(first.envelope)!==JSON.stringify(last.envelope))throw Error('unstable or unsupported research')
 if(audit.trading_approved!==false||audit.usage?.data_credits!==0||audit.usage.ai_credits!==0||
    first.budget?.provider_credits!==0||first.budget.ai_credits!==0)throw Error('unsafe budget or approval')
 return {stored,steps:trace.length,evidence:audit.evidence.length,decision:audit.decision_id}
}
