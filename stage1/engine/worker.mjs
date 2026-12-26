import {next,lookup,enqueue} from './queue.mjs'
import {research,remember} from './research.mjs'
import {attachSec} from '../data/sec-live.mjs'
import legacy from '../../cloud245/worker.mjs'
import {page} from '../ui/page.mjs'
import {read,start,step,compact} from './session.mjs'
import {fromStored500} from '../data/stored500.mjs'
import {metrics} from './metrics.mjs'
async function launch(db,p){
 if(p.op==='enqueue')return enqueue(db,p)
 if(p.run?.startsWith('job-'))throw Error('reserved queue run')
 if(p.op==='research')return research(db,p)
 if(p.run?.startsWith('ask-'))throw Error('reserved research run')
 const auto=p.op==='metrics'
 if(typeof p.run!=='string'||p.run.startsWith('bars-')||p.run.startsWith('metrics-')!==auto)throw Error('run mode mismatch')
 const s=await start(db,{run:p.run,symbol:p.symbol,question:p.question,web:p.web,...(auto?{mode:'metrics'}:{})})
 if(auto&&s.mode!=='metrics')throw Error('existing run mode mismatch')
 return auto&&s.status==='open'?metrics(db,p.run):s
}
const headers={'cache-control':'no-store'}
const json=(x,status=200)=>Response.json(x,{status,headers})
async function host(db,a,p){
 if(a.action==='step'){
  if(p.op==='enqueue')return compact(await enqueue(db,p))
  if(p.op==='begin'){
   if(!/^job-[a-z0-9-]{1,28}$/.test(p.run)||a.choice_json.length>120000)throw Error('invalid job')
   const job=await lookup(db,p.run)
   if(!['queued','collecting'].includes(job.status))return compact(job)
   const input=await fromStored500(p.pages)
   const state=await start(db,{run:job.run,question:job.question,symbol:job.symbol,
     mode:'stored500',storedPriceId:input.priceId},async()=>attachSec(input,{proof:p.secProof}))
   await remember(db,state)
   return compact(state)
  }
  if(p.op==='start500'){
   if(typeof p.run!=='string'||!p.run.startsWith('bars-')||p.symbol!=='NVDA'||p.web!==undefined||
      a.choice_json.length>120000)throw Error('invalid stored window request')
   // Validate before touching R2. Never fall back to the archive or fetch provider data.
   const input=await fromStored500(p.pages)
   const state=await start(db,{run:p.run,symbol:p.symbol,question:p.question,
     mode:'stored500',storedPriceId:input.priceId},async()=>p.secProof!==undefined||p.refreshSec===true?attachSec(input,{proof:p.secProof}):input)
   await remember(db,state)
   return compact(state)
  }
  if(p.op==='research'||p.op==='start'||p.op==='metrics')return compact(await launch(db,p))
  if(p.run?.startsWith('metrics-'))throw Error('reserved run')
  if(p.op==='step')return compact(await step(db,p))
 }
 if(a.action==='read'){
  if(p.op==='next')return compact(await next(db))
  const s=await lookup(db,p.run)
  if(p.op==='read')return compact(s)
  if(p.op==='audit')return s.envelope??{status:s.status}
  if(p.op==='trace')return s.history
 }
 throw Error('invalid stage operation')
}
export default {async fetch(req,env){
 const u=new URL(req.url),path=u.pathname,db=env.BUCKET
 if(path==='/mcp'&&req.method==='POST'){
  const {id,method,params}=await req.clone().json()
  const reply=result=>json({jsonrpc:'2.0',id,result})
  if(method==='tools/list'){
   const r=await (await legacy.fetch(req,env)).json()
   r.result.tools[0].description='NVDA. In choice_json use {stage1:true,op,run}. Read action for read, trace, audit, next (first pending job or empty). Step enqueue (job- prefix, question, NVDA symbol), begin (queued job run, pages as for start500, optional secProof). Step action for research (ask- prefix, NVDA symbol and question, current stored data), start500 (bars- run prefix, symbol NVDA, question, pages array of five consecutive get_stored_alpaca_bars results, optional refreshSec or secProof), metrics (fixed statistical report, no LLM, metrics- run prefix, symbol and question), start (+symbol,question) or step (+revision,actor,reason,choice). Choices returns_risk with window, calc with args and sources, delegate with agent task sources, assigned agent submit with text citing own calculation, final text with [eN]. Unmarked calls use legacy archive.'
   return json(r)
  }
  if(method==='tools/call'&&params?.name==='nvda245_research'){
   const a=params.arguments
   let p
   try{p=JSON.parse(a?.choice_json)}catch{}
   if(p?.stage1===true){
    try{return reply({content:[{type:'text',text:JSON.stringify(await host(db,a,p))}]})}
    catch(e){return reply({isError:true,content:[{type:'text',text:e.message.slice(0,300)}]})}
   }
  }
 }
 if(req.method==='GET'){
  if(path==='/archive')return legacy.fetch(new Request(new URL('/',u)),env)
  if(path==='/')return new Response(page,{headers:{...headers,'content-type':'text/html;charset=utf-8'}})
  if(path==='/stage1/state'){
   try{return json(await lookup(db,u.searchParams.get('run')))}catch{return json({error:'run not found'},404)}
  }
 }
 if(path==='/stage1/start'&&req.method==='POST'&&req.headers.get('origin')===u.origin&&req.headers.get('content-type')==='application/json'){
  try{const {run,symbol,question,mode}=await req.json()
   return json(await launch(db,{run,symbol,question,op:mode==='enqueue'?'enqueue':mode==='research'?'research':mode==='metrics'?'metrics':'start'}))}catch(e){return json({error:e.message.slice(0,250)},409)}
 }
 return legacy.fetch(req,env)
}}
