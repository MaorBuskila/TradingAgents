// Trusted operator only. No writes, routes, viewer-controlled inputs or private output.
import {openD1} from './d1.mjs'
import {subject} from './identity.mjs'

export function prerequisites({tables,keys}) {
 const names=new Set(tables)
 const vars=new Set(keys)
 return ['portfolio_draft','stage5_reports'].filter(t=>!names.has(t))
  .concat(['S5_MODE','S5_OWNER','S5_KEY'].filter(k=>!vars.has(k)))
}

export async function readiness({env,getChatGPTUser,expected}) {
 try {
  const {DB:db,S5_OWNER:ownerId,S5_MODE:mode,S5_KEY:encoded}=env
  if(!['portfolio','five'].includes(mode))return 'disabled'
  if(!subject(ownerId)||!subject(encoded))return 'configuration'
  const key=Uint8Array.from(atob(encoded),x=>x.charCodeAt(0))
  if(key.length!==32)return 'configuration'
  const viewer=await getChatGPTUser()
  if(viewer?.userId!==ownerId||!subject(viewer.email))return 'identity'
  for(const [table,columns] of [['portfolio_draft','id,user_id'],['stage5_reports','user_id,day,nonce,payload']]){
   try { await db.prepare('SELECT '+columns+' FROM '+table+' LIMIT 0').first() }
   catch { return 'unavailable:'+table }
  }
  const reader=openD1({db,getChatGPTUser,ownerId,key})
  const report=await reader.read({expected,mode})
  return report?.entries.length===(mode==='portfolio'?2:5)?'readable':'unavailable'
 } catch { return 'unavailable' }
}
