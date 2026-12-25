// One host choice per original Engine turn. No network or credential access.
import { createEngine } from '../upstream/dist/engine/factory.js'
import { EvidenceStore, restoreEvidence } from '../upstream/dist/tools/evidence-store.js'
export const allowed = ['calc','returns_risk','correlation','beta']
export async function advance(saved, question, choice) {
  if (!choice || (choice.name ? !allowed.includes(choice.name) || choice.text != null :
      typeof choice.text !== 'string' || !choice.text.trim() || choice.text.length > 5000))
    throw Error('Invalid model step')
  const rows = structuredClone(saved?.rows ?? [])
  const initial = rows.length
  const prior = saved?.checkpoint
  const evidence = new EvidenceStore(batch=>rows.push(...batch),
    prior ? restoreEvidence(rows, new Set(rows.map(row=>row.turn))) : undefined)
  const model={provider:'openai-compatible', model:'host', baseURL:'https://host.invalid/v1',
    thinking:'none', sampling:{plain:{},thinking:{}}}
  const callId='step_'+((prior?.restore.turns??0)+1)
  let tools, calls=0
  async function transport(url,init){
    if(String(url)!==model.baseURL+'/chat/completions'||++calls>2) throw Error('Unexpected request')
    const req=JSON.parse(init.body)
    let delta, reason='stop'
    if(calls===1){
      tools=req.tools.map(t=>t.function).filter(t=>allowed.includes(t.name))
      if(choice.name){
        if(!tools.some(t=>t.name===choice.name))throw Error('Missing tool')
        delta={role:'assistant', tool_calls:[{index:0,id:callId,type:'function',
          function:{name:choice.name,arguments:JSON.stringify(choice.args??{})}}]}
        reason='tool_calls'
      }else delta={role:'assistant',content:choice.text}
    }else{
      const reply=req.messages.at(-1)
      if(reply.role!=='tool'||reply.tool_call_id!==callId)throw Error('Unexpected tool result')
      delta={role:'assistant',content:reply.content}
    }
    const body=[{delta,finish_reason:null},{delta:{},finish_reason:reason}].map(c=>
      'data: '+JSON.stringify({id:callId,object:'chat.completion.chunk',created:0,model:'host',choices:[{index:0,...c}]})+'\n\n'
    ).join('')+'data: [DONE]\n\n'
    return new Response(body,{headers:{'content-type':'text/event-stream'}})
  }
  const engine=createEngine({version:'1.0.4',model,fetch:transport,providers:{},contextWindow:65536,
    session:prior?.session,restore:structuredClone(prior?.restore),evidence})
  const turn=engine.ask(question)
  for await(const event of turn.events) {}
  const {status,answer}=await turn.outcome
  if(status!=='completed'||calls!==(choice.name?2:1))throw Error('Engine step failed')
  if(rows.length!==initial+(choice.name?1:0))throw Error('Missing evidence: '+answer.slice(0,300))
  return {checkpoint:{session:engine.session,restore:engine.state()},rows,answer,tools}
}
