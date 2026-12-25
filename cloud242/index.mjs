import {run} from './transport.mjs'
import data from './nvdata.json' with {type:'json'}
const tools=[{name:'nvda242_probe',description:'Private NVDA v24.2.2 experiment. Call with step measure and metric return for close change or volume for volume change. Then step read with same metric to check storage. Only a dated snapshot. No trades.',inputSchema:{type:'object',properties:{step:{enum:['measure','read'],type:'string'},metric:{enum:['return','volume'],type:'string'}},required:['step','metric'],additionalProperties:false}}]
async function probe(env,{step,metric}){
 if(!['read','measure'].includes(step)||!['return','volume'].includes(metric))throw Error('Bad input')
 const key='v2422/'+data.priceId+'/'+metric
 const saved=await env.BUCKET.get(key)
 if(saved)return {cached:true,...await saved.json()}
 if(step==='read')return {status:'empty'}
 const [a,b]=data.bars
 const field=metric==='return'?'close':'volume'
 const values={a:a[field],b:b[field]}
 const expression='(b-a)/a*100'
 const question=JSON.stringify({symbol:'NVDA',field,values,expression,source:data.source,dates:[a.day,b.day]})
 const out=await run(async(req,n)=>{
   if(n===1&&req.tools.some(t=>t.function.name==='calc'))return {tool:'calc',expression,values}
   const msg=req.messages.at(-1)
   if(n!==2||msg.role!=='tool'||!msg.content.includes('[e1] calc'))throw Error('missing evidence')
   const value=Number(msg.content.split('value: ').pop())
   if(!Number.isFinite(value)||Math.abs(value-(values.b-values.a)/values.a*100)>0.0001)throw Error('invalid result')
   return {text:'NVDA '+field+' change '+value+'% [e1]'}
 },question)
 if(out.evidence!==1||out.calls!==2)throw Error('incomplete')
 const record={...out,metric,values,expression,priceId:data.priceId,dates:[a.day,b.day],source:data.source,basis:data.basis,gate:data.gate,independentConfirmation:false,created:new Date().toISOString(),mode:'original engine, scripted calc transport, MCP host interprets'}
 const ok=await env.BUCKET.put(key,JSON.stringify(record),{onlyIf:{etagDoesNotMatch:'*'}})
 return ok?{cached:false,...record}:probe(env,{step:'read',metric})
}
export default {async fetch(request,env){
 const url=new URL(request.url)
 if(url.pathname!=='/mcp')return new Response('NVDA · v24.2.2 · Private MCP test · Alpaca SIP 23–24 Dec 2026 · Research only')
 if(request.method!=='POST')return new Response(null,{status:405})
 const {id,method,params}=await request.json()
 const reply=result=>Response.json({jsonrpc:'2.0',id,result})
 if(method==='server/discover')return reply({supportedVersions:['2026-07-28'],capabilities:{tools:{}},serverInfo:{name:'NVDA Lab',version:'24.2.2'}})
 if(method==='tools/list')return reply({tools})
 if(method==='tools/call'&&params.name===tools[0].name){
 try{const r=await probe(env,params.arguments);console.log('nvda242',r.metric,r.cached,r.created,r.status);return reply({content:[{type:'text',text:JSON.stringify(r)}]})}
 catch(e){console.error(String(e).slice(0,150));return reply({isError:true,content:[{type:'text',text:'Probe failed'}]})}
 }
 return Response.json({jsonrpc:'2.0',id,error:{code:-32601,message:'Unknown method'}})
}}
