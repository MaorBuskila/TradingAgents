import {advance,allowed,specialists} from './engine/advance.mjs'
import {project} from './contract.mjs'
import input from './private/input.json' with {type:'json'}
import {page} from './page.mjs'
const objective='Evaluate NVDA across price history, the latest filing, institutional positioning, policy and dated company news. Consider both opportunity and risk. Delegate selectively. Choose relevant calculations, test conflicting interpretations, explain uncertainty and cite computed evidence. No order execution.'
const tool={name:'nvda245_research',description:'Private NVDA research. Read first. Step uses current revision and choice_json containing {name,args} or {text} with [eN] citations. For returns_risk use args {window:50} for raw closes. For delegate use args {agent,task,evidence:[e1]} plus top-level report with matching citations. Supply a short purpose in reason. No orders or paid calls.',inputSchema:{type:'object',properties:{action:{type:'string',enum:['read','step']},revision:{type:'integer'},choice_json:{type:'string'},reason:{type:'string'}},required:['action'],additionalProperties:false}}
const run='nvda245-dec24', key='research/'+run+'/'+input.manifest
const fresh=()=>({run,objective,input,input_id:input.manifest,revision:0,attempts:0,elapsed_ms:0,status:'open',history:[]})
const view=({checkpoint,rows,...rest})=>({...rest,specialists,available:allowed,budget:{max_attempts:12,provider_credits:0,ai_credits:0},evidence_count:rows?.length??0})
const check=(ok,msg)=>{if(!ok)throw Error(msg)}
export async function handle(bucket,p){
 const f=await bucket.get(key), s=f?await f.json():fresh()
 if(p.action==='read')return view(s)
 check(p.action==='step'&&Number.isSafeInteger(p.revision)&&p.revision>=0,'invalid action')
 check(typeof p.choice_json==='string'&&p.choice_json.length<=4500&&typeof p.reason==='string'&&p.reason.trim()&&p.reason.length<=320,'invalid request')
 const c=JSON.parse(p.choice_json)
 if(c.name==='returns_risk'&&c.args?.window){
   const n=c.args.window
   check(Number.isInteger(n)&&n>=2&&n<=input.history50.length,'bad window')
   const bars=input.history50.slice(-n)
   c.args={series:[{label:'NVDA raw',dates:bars.map(b=>b.day),values:bars.map(b=>b.close)}]}
 }
 if(c.name==='delegate'){
   check(Array.isArray(c.sources)&&c.sources.length>0&&c.sources.every(k=>Object.hasOwn(input.sources,k)),'source keys required')
   check(specialists.includes(c.args?.agent),'invalid specialist')
   c.args.task+='\n'+JSON.stringify(c.sources.map(k=>input.sources[k]))
 }
 const sig=JSON.stringify([c,p.reason])
 if(p.revision<s.revision){
   const old=s.history[p.revision]
   check(old&&sig===JSON.stringify([old.choice,old.reason]),'revision conflict')
   return {...view(s),cached:true}
 }
 check(s.status==='open'&&s.revision===p.revision,'revision conflict')
 if(c.name)check(allowed.includes(c.name)&&c.args&&!c.text&&s.attempts<11,'unsupported tool or budget')
 else {
   check(typeof c.text==='string'&&c.text.trim()&&s.history.length,'answer required')
   const refs=[...c.text.matchAll(/\[e(\d+)\]/g)]
   check(refs.length&&refs.every(m=>s.history.some(t=>t.answer.startsWith(m[0]))),'invalid evidence')
 }
 const start=Date.now()
 check(s.attempts<12,'budget exhausted')
 if(s.pending)check(s.pending.sig===sig&&start-s.pending.start>60000,'pending')
 const pending={...s,attempts:s.attempts+1,pending:{sig,start}}
 const lock=await bucket.put(key,JSON.stringify(pending),{onlyIf:f?{etagMatches:f.etag}:{etagDoesNotMatch:'*'}})
 check(lock,'busy')
 try{
   const result=await advance(s.checkpoint?s:null,s.revision?'Continue research using saved evidence.':objective+JSON.stringify(input),c)
   const state={...pending,checkpoint:result.checkpoint,rows:result.rows,revision:s.revision+1,
    elapsed_ms:s.elapsed_ms+Date.now()-start,status:c.name?'open':'completed',
    history:[...s.history,{choice:c,delegation:result.delegation??null,reason:p.reason,answer:result.answer,created:new Date().toISOString()}]}
   delete state.pending
   if(!c.name)state.envelope=project(state)
   const saved=await bucket.put(key,JSON.stringify(state),{onlyIf:{etagMatches:lock.etag}})
   check(saved,'reservation changed')
   return view(state)
 }catch(e){
   const failed={...pending,elapsed_ms:s.elapsed_ms+Date.now()-start}
   delete failed.pending
   await bucket.put(key,JSON.stringify(failed),{onlyIf:{etagMatches:lock.etag}})
   throw e
 }
}
export default {async fetch(req,env){
 const path=new URL(req.url).pathname
 if(path==='/mcp'&&req.method==='POST'){
  const {id,method,params}=await req.json()
  const reply=result=>Response.json({jsonrpc:'2.0',id,result})
  if(method==='server/discover'||method==='initialize')return reply({protocolVersion:'2026-07-28',supportedVersions:['2026-07-28'],serverInfo:{name:'NVDA Lab',version:'24.4'},capabilities:{tools:{}}})
  if(method==='tools/list')return reply({tools:[tool]})
  if(method==='tools/call'&&params.name===tool.name){
   try{
    const v=await handle(env.BUCKET,params.arguments)
    const compact={...v,input:{...v.input,history50:v.input.history50.map(x=>[x.day,x.close])},
      history:v.history.map(t=>({reason:t.reason,answer:t.answer,created:t.created,delegation:t.delegation})),envelope:v.envelope?.decision}
    return reply({content:[{type:'text',text:JSON.stringify(compact)}]})
   }
   catch(e){return reply({isError:true,content:[{type:'text',text:e.message.slice(0,350)}]})}
  }
  return Response.json({jsonrpc:'2.0',id,error:{code:-32601,message:'Unsupported'}})
 }
 if(path==='/state'&&req.method==='GET')return Response.json(await handle(env.BUCKET,{action:'read'}),{headers:{'cache-control':'no-store'}})
 if(path==='/step'&&req.method==='POST'&&req.headers.get('origin')===new URL(req.url).origin&&req.headers.get('content-type')==='application/json'){
  try{return Response.json(await handle(env.BUCKET,await req.json()))}catch(e){return Response.json({error:e.message.slice(0,350)},{status:409})}
 }
 if(path==='/')return new Response(page,{headers:{'content-type':'text/html;charset=utf-8','cache-control':'no-store'}})
 return new Response('Not found',{status:404})
}}
