import {advance} from './engine243.mjs'
import input from './data243.json' with {type:'json'}
const tools=[{name:'nvda243_research',description:'NVDA dynamic research. Start with action read. Each step uses current revision and choice_json, a JSON string with name and args for a tool, or text for a final answer with [e1] citations. Read returns stored progress. Isolated, no trades.',inputSchema:{type:'object',properties:{run:{type:'string',pattern:'^[a-z0-9_-]{1,32}$'},action:{type:'string',enum:['read','step']},revision:{type:'integer'},choice_json:{type:'string'}},required:['run','action'],additionalProperties:false}}]
const objective='Assess NVDA recovery and strength of confirmation from the supplied snapshot. Cite evidence, limitations and keep Wait. No orders.'
const options={calc:'{expression:"(b-a)/a*100",values:{a:number,b:number}} or calculate other expressions. Reference previous evidence via {ref:"e1",path:"value"} instead of a number.',returns_risk:'{series:[{label:"NVDA",dates:[ISO days],values:[closes]}]}. Total return and drawdown available. Insufficient data for volatility or Sharpe.'}
export async function probe(env,{run,action,revision,choice_json}){
 if(typeof run!=='string'||!/^[a-z0-9_-]{1,32}$/.test(run))throw Error('invalid run')
 const key='v243/'+input.priceId+'/'+run
 const file=await env.BUCKET.get(key)
 const old=file?await file.json():{revision:0,history:[],status:'open'}
 const view=s=>({run,objective,input,options,revision:s.revision,status:s.status,turns:s.checkpoint?.restore.turns,evidence:s.rows?.length,history:s.history})
 if(action==='read')return view(old)
 if(action!=='step'||revision!==old.revision||old.status!=='open')return {...view(old),rejected:true}
 if(typeof choice_json!=='string'||choice_json.length>4000)throw Error('bad step')
 const choice=JSON.parse(choice_json)
 if(choice.name){
   if(!Object.hasOwn(options,choice.name)||!choice.args||revision>=7)throw Error('bad tool or budget')
 }else{
   const refs=[...String(choice.text).matchAll(/\[e(\d+)\]/g)]
   if(!revision||!refs.length||refs.some(r=>+r[1]<1||+r[1]>old.rows.length))throw Error('include valid [e1] citations')
 }
 const result=await advance(old,revision?'Continue NVDA research or summarize with citations.':objective+JSON.stringify(input),choice)
 const state={checkpoint:result.checkpoint,rows:result.rows,revision:revision+1,status:choice.name?'open':'completed',
 history:[...old.history,{choice,answer:result.answer,created:new Date().toISOString()}]}
 const committed=await env.BUCKET.put(key,JSON.stringify(state),{onlyIf:file?{etagMatches:file.etag}:{etagDoesNotMatch:'*'}})
 if(!committed)return {...await probe(env,{run,action:'read'}),rejected:true}
 return view(state)
}
export default {async fetch(request,env){
 const url=new URL(request.url)
 if(url.pathname!=='/mcp')return new Response('NVDA · v24.2.3 · Private MCP test · Alpaca SIP 23–24 Dec 2026 · Research only')
 if(request.method!=='POST')return new Response(null,{status:405})
 const {id,method,params}=await request.json()
 const reply=result=>Response.json({jsonrpc:'2.0',id,result})
 if(method==='server/discover')return reply({supportedVersions:['2026-07-28'],capabilities:{tools:{}},serverInfo:{name:'NVDA Lab',version:'24.2.3'}})
 if(method==='tools/list')return reply({tools})
 if(method==='tools/call'&&params.name===tools[0].name){
 try{const r=await probe(env,params.arguments);console.log('nvda243',r.run,r.revision,r.turns,r.status);return reply({content:[{type:'text',text:JSON.stringify(r)}]})}
 catch(e){console.error(String(e).slice(0,150));return reply({isError:true,content:[{type:'text',text:String(e).slice(0,240)}]})}
 }
 return Response.json({jsonrpc:'2.0',id,error:{code:-32601,message:'Unknown method'}})
}}
