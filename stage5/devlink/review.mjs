import {openD1,writerD1} from '../private/d1.mjs'
import {subject} from '../private/identity.mjs'
const bytes=s=>Uint8Array.from(atob(s),x=>x.charCodeAt(0))
export async function review(env,getChatGPTUser,sealed){
 const {S5_OWNER_EMAIL:email,S5_MODE:mode,S5_KEY:encoded,DB:db}=env
 if(!subject(email)||!subject(encoded)||!['five','portfolio'].includes(mode))return null
 const user=await getChatGPTUser()
 if(!subject(user?.userId)||!subject(user.email)||user.email.toLowerCase()!==email.toLowerCase())return null
 const ownerId=user.userId
 const key=bytes(encoded)
 const [salt,iv,data]=sealed.map(bytes)
 const material=await crypto.subtle.importKey('raw',key,'HKDF',false,['deriveKey'])
 const derived=await crypto.subtle.deriveKey({name:'HKDF',salt,info:new TextEncoder().encode('devlink-v1'),hash:'SHA-256'},material,{name:'AES-GCM',length:256},false,['decrypt'])
 const snapshots=JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({name:'AES-GCM',iv},derived,data)))
 // Dedicated Dev DB only. The primary ID is immutable. Never copy another Site's user ID.
 await db.prepare("CREATE TABLE IF NOT EXISTS portfolio_draft(id TEXT PRIMARY KEY,user_id TEXT NOT NULL,archive BLOB NOT NULL)").run()
 await db.prepare("INSERT INTO portfolio_draft(id,user_id,archive) VALUES('primary',?,?) ON CONFLICT(id) DO NOTHING").bind(ownerId,data.buffer).run()
 const bound=await db.prepare("SELECT user_id,archive FROM portfolio_draft WHERE id='primary' AND user_id=?").bind(ownerId).first()
 if(bound?.user_id!==ownerId)return null
 const stored=new Uint8Array(bound.archive)
 if(stored.length!==data.length||!stored.every((v,i)=>v===data[i]))throw Error('snapshot mismatch')
 const options={db,getChatGPTUser,ownerId,key}
 const writer=writerD1(options),reader=openD1(options)
 await writer.initialize()
 const results=[]
 for(const {day,entries,holdings,effectiveAt} of snapshots){
  if(!entries.every((e,i)=>holdings.includes(e.symbol)===(i<2)))throw Error('portfolio mismatch')
  let result=await reader.read({expected:day,mode:'five'})
  if(!result){
   await writer.put({day,entries})
   result=await reader.read({expected:day,mode:'five'})
  }
  if(JSON.stringify(result)!==JSON.stringify({day,entries}))throw Error('archive mismatch')
  results.push({day,effectiveAt,entries:result.entries.slice(0,mode==='five'?5:2)})
 }
 return results
}
