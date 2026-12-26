// LAB-245. All inference choices are supplied by the authenticated research host.
// Keep upstream prompts, caps, run_agent, handoffs, computation and restoration.
// Disable provider-dependent tools in the catalog instead of inventing provider access.
import {createEngine} from './upstream/src/engine/factory.js'
import {builtinCatalog} from './upstream/src/agents/catalog.js'
import {EvidenceStore,restoreEvidence} from './upstream/src/tools/evidence-store.js'
const catalog=builtinCatalog()
catalog.agents=catalog.agents.map(agent=>({...agent,tools:[]}))
export const specialists=catalog.agents.map(a=>a.name)
export const allowed=['calc','returns_risk','correlation','beta','delegate']
const check=(ok,message)=>{if(!ok)throw Error(message)}
const bounded=(t,n)=>typeof t==='string'&&t.trim()&&t.length<=n
const model={provider:'openai-compatible',model:'host',baseURL:'https://host.invalid/v1',
  thinking:'none',sampling:{plain:{},thinking:{}}}
function prepare(choice,rows){
  if(!choice?.name){
    check(bounded(choice?.text,5000),'Invalid final step')
    return {text:choice.text}
  }
  check(allowed.includes(choice.name)&&choice.text==null,'Unsupported operation')
  if(choice.name!=='delegate')return {name:choice.name,args:choice.args??{}}
  const {agent,task,evidence=[]}=choice.args??{}
  check(specialists.includes(agent)&&bounded(task,4000)&&task.trim().length>=10,'Invalid specialist brief')
  check(bounded(choice.report,3000),'Missing host specialist report')
  check(Array.isArray(evidence)&&evidence.every(id=>/^e[1-9]\d*$/.test(id)&&rows.some(r=>r.id===id)),'Unknown evidence')
  const refs=[...choice.report.matchAll(/\[(e\d+)\]/g)].map(m=>m[1])
  check(refs.every(id=>evidence.includes(id))&&(!evidence.length||refs.length),'Unsupported specialist citation')
  return {name:'run_agent',args:{agent,title:agent+' research',brief:task,evidence}}
}
export async function advance(saved,question,choice){
  const rows=structuredClone(saved?.rows??[])
  const before=rows.length, prior=saved?.checkpoint
  const step=prepare(choice,rows)
  const delegated=step.name==='run_agent'
  const evidence=new EvidenceStore(batch=>rows.push(...batch),
    prior?restoreEvidence(rows,new Set(rows.map(row=>row.turn))):undefined)
  const id='step_'+((prior?.restore.turns??0)+1)
  let calls=0,tools
  const expected=delegated?3:step.name?2:1
  async function transport(url,init){
    check(String(url)===model.baseURL+'/chat/completions'&&++calls<=expected,'Unexpected request')
    const req=JSON.parse(init.body)
    let delta, reason='stop'
    if(calls===1){
      tools=req.tools.map(t=>t.function).filter(t=>allowed.includes(t.name)||t.name==='run_agent')
      if(step.name){
        check(tools.some(t=>t.name===step.name),'Missing tool')
        delta={role:'assistant',tool_calls:[{index:0,id,type:'function',
          function:{name:step.name,arguments:JSON.stringify(step.args)}}]}
        reason='tool_calls'
      }else delta={role:'assistant',content:step.text}
    }else if(delegated&&calls===2){
      check(!req.tools?.some(t=>t.function.name==='run_agent')&&req.messages.at(-1)?.role==='user','Child context missing')
      delta={role:'assistant',content:choice.report}
    }else{
      const reply=req.messages.at(-1)
      check(reply.role==='tool'&&reply.tool_call_id===id,'Unexpected tool reply')
      delta={role:'assistant',content:reply.content}
    }
    const body=[{delta,finish_reason:null},{delta:{},finish_reason:reason}].map(c=>
      'data: '+JSON.stringify({id,object:'chat.completion.chunk',created:0,model:'host',choices:[{index:0,...c}]})+'\n\n'
    ).join('')+'data: [DONE]\n\n'
    return new Response(body,{headers:{'content-type':'text/event-stream'}})
  }
  const engine=createEngine({version:'1.0.4',model,fetch:transport,providers:{},catalog,contextWindow:65536,
    session:prior?.session,restore:structuredClone(prior?.restore),evidence})
  const turn=engine.ask(question)
  for await(const event of turn.events){}
  const {status,answer}=await turn.outcome
  check(status==='completed'&&calls===expected,'Engine step failed')
  check(rows.length===before+(step.name?1:0),'Evidence mismatch')
  let delegation
  if(delegated){
    const row=rows.at(-1)
    check(row.tool==='run_agent'&&row.payload?.agent===step.args.agent&&row.payload.status==='completed','Delegation failed')
    delegation={agent:row.payload.agent,status:row.payload.status}
  }
  return {checkpoint:{session:engine.session,restore:engine.state()},rows,answer,tools,delegation}
}
