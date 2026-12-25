import {createEngine} from './upstream/dist/engine/factory.js'
const model={provider:'openai-compatible',model:'stub',baseURL:'https://offline.invalid/v1',thinking:'none',sampling:{plain:{},thinking:{}}}
export default {async test(){
 let calls=0
 const fixture=async (url,init)=>{
  if(String(url)!==model.baseURL+'/chat/completions') throw Error('unexpected request')
  calls++
  if(calls===2&&!JSON.parse(init.body).messages.some(m=>m.role==='tool'&&JSON.stringify(m).includes('437')))throw Error('missing calculation')
  if(calls===3&&!JSON.parse(init.body).messages.some(m=>m.role==='assistant'&&JSON.stringify(m).includes('Fixture complete')))throw Error('missing history')
  const chunks=calls===1?[{delta:{role:'assistant',tool_calls:[{index:0,id:'call_fixture',type:'function',function:{name:'calc',arguments:JSON.stringify({expression:'19*23',values:{}})}}]},finish_reason:null},{delta:{},finish_reason:'tool_calls'}]:[{delta:{role:'assistant',content:'Fixture complete.'},finish_reason:null},{delta:{},finish_reason:'stop'}]
  const body=chunks.map(choice=>'data: '+JSON.stringify({id:'s',object:'chat.completion.chunk',created:0,model:'stub',choices:[{index:0,...choice}]})+'\n\n').join('')+'data: [DONE]\n\n'
  return new Response(body,{headers:{'content-type':'text/event-stream'}})
 }
 const settings={version:'1.0.4',model,fetch:fixture,contextWindow:32768}
 const engine=createEngine(settings)
 const free=engine.offered()
 const control=createEngine({...settings,tauricKey:'offline-fixture-only'}).offered()
 console.log(JSON.stringify({free,control:[control.agents.length,control.skills.length]}))
 if(free.agents.length||free.skills.length||control.agents.length!==4||control.skills.length!==16)throw Error('catalog mismatch')
 const turn=engine.ask('Calculate 19 times 23, then say Fixture complete.')
 for await(const event of turn.events) {}
 const {status,answer,error}=await turn.outcome
 console.log(JSON.stringify({status,answer,error,calls}))
 if(answer!=='Fixture complete.'||calls!==2||status!=='completed')throw Error('fixture failed')
 const restore=JSON.parse(JSON.stringify(engine.state()))
 const resumed=createEngine({...settings,session:engine.session,restore})
 const follow=resumed.ask('Repeat your previous answer.')
 for await(const event of follow.events) {}
 const next=await follow.outcome
 console.log(JSON.stringify({id:follow.id,status:next.status,answer:next.answer,calls}))
 if(next.answer!=='Fixture complete.'||follow.id!=='t2'||calls!==3||next.status!=='completed')throw Error('restore failed')
}}
