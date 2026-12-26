import {retrieve} from '../engine/retrieve.mjs'
import {drive} from './drive.mjs'

// Persist the run ID before entry. Reconnect with the same ID, even after losing a reply.
// An open callback returns public text with line numbers from the host web tool.
export async function research({run,question,open,getFacts,call,...callbacks}){
 if(!/^[a-z0-9-]{3,32}$/.test(run)||typeof question!=='string'||!question.trim()||question.length>800)throw Error('invalid research request')
 const invoke=(action,op,data={})=>call({action,choice_json:JSON.stringify({stage1:true,run,op,...data})})
 let result=await invoke('read','read')
 const prior=result.isError?null:JSON.parse(result.content[0].text)
 if(prior&&(prior.run!==run||prior.symbol!=='NVDA'||prior.question!==question))throw Error('research identity mismatch')
 const collecting=prior?.status==='collecting'
 const expired=collecting&&Date.now()-Date.parse(prior.collectionStartedAt??prior.created)>=60000
 if(collecting&&!expired)return {reason:'collecting',steps:0,state:prior}
 if(expired||(result.isError&&result.content[0].text==='run not found')){
   const web=await retrieve(open,getFacts)
   result=await invoke('step','start',{question,symbol:'NVDA',web})
 }
 if(result.isError)throw Error(result.content[0].text)
 const state=JSON.parse(result.content[0].text)
 if(state.symbol!=='NVDA'||state.question!==question||state.run!==run)throw Error('research identity mismatch')
 if(state.status!=='completed'&&!state.input?.dataQuality?.hostChecked)throw Error('verified host input required')
 return drive({...callbacks,run,call,inputId:state.input_id})
}
