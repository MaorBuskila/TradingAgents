// Transport for an explicitly hosted, isolated research turn. No outbound fetch.
import {createEngine} from '../upstream/dist/engine/factory.js'
const synthetic='For synthetic closing prices 128, 120, 96, 114 in chronological order, calculate the worst peak-to-trough percentage change using calc. Give a one-sentence Hebrew answer including peak and trough. Use only the numbers given.'
export async function run(exchange,question=synthetic){
  const model={provider:'openai-compatible',model:'host',baseURL:'https://host.invalid/v1',thinking:'none',sampling:{plain:{},thinking:{}}}
  let calls=0
  async function transport(url,init){
    if(String(url)!==model.baseURL+'/chat/completions'||++calls>3)throw Error('Unexpected request')
    const request=JSON.parse(init.body)
    const reply=await exchange(request,calls,init.signal)
    init.signal?.throwIfAborted()
    let chunks
    if(reply.tool==='calc' && typeof reply.expression==='string' && reply.expression.length<=256){
      chunks=[{delta:{role:'assistant',tool_calls:[{index:0,id:'call_'+calls,type:'function',function:{name:'calc',arguments:JSON.stringify({expression:reply.expression,values:reply.values??{}})}}]},finish_reason:null},{delta:{},finish_reason:'tool_calls'}]
    }else if(!reply.tool && typeof reply.text==='string' && reply.text.trim() && reply.text.length<=2000){
      chunks=[{delta:{role:'assistant',content:reply.text},finish_reason:null},{delta:{},finish_reason:'stop'}]
    }else throw Error('Unsupported host response')
    const body=chunks.map(choice=>'data: '+JSON.stringify({id:'s'+calls,object:'chat.completion.chunk',created:0,model:'host',choices:[{index:0,...choice}]})+'\n\n').join('')+'data: [DONE]\n\n'
    return new Response(body,{headers:{'content-type':'text/event-stream'}})
  }
  const engine=createEngine({version:'1.0.4',model,fetch:transport,providers:{},contextWindow:65536})
  const turn=engine.ask(question)
  for await(const event of turn.events) {}
  const {status,answer,error,evidence}=await turn.outcome
  if(status!=='completed')throw Error(JSON.stringify(error??status))
  return {status,answer,calls,evidence:evidence.length}
}
