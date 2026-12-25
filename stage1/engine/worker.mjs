import legacy from '../../cloud245/worker.mjs'
import {page} from '../ui/page.mjs'
import {read,start,step,compact} from './session.mjs'
const headers={'cache-control':'no-store'}
const json=(x,status=200)=>Response.json(x,{status,headers})
async function host(db,a,p){
 if(a.action==='step'){
  if(p.op==='start')return compact(await start(db,p))
  if(p.op==='step')return compact(await step(db,p))
 }
 if(a.action==='read'){
  const s=await read(db,p.run)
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
   r.result.tools[0].description='NVDA. In choice_json use {stage1:true,op,run}. Read action for read, trace, audit. Step action for start (+symbol,question) or step (+revision,actor,reason,choice). Choices returns_risk with window, calc with args and sources, delegate with agent task sources, assigned agent submit with text citing own calculation, final text with [eN]. Unmarked calls use legacy archive.'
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
   try{return json(await read(db,u.searchParams.get('run')))}catch{return json({error:'run not found'},404)}
  }
 }
 if(path==='/stage1/start'&&req.method==='POST'&&req.headers.get('origin')===u.origin&&req.headers.get('content-type')==='application/json'){
  try{return json(await start(db,(({run,symbol,question})=>({run,symbol,question}))(await req.json())))}catch(e){return json({error:e.message.slice(0,250)},409)}
 }
 return legacy.fetch(req,env)
}}
