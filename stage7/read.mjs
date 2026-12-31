import {openD1} from './d1.mjs'
export async function loadDaily(env,getChatGPTUser,expected){
 const mode=env.S5_MODE
 if(!expected||!['five','portfolio'].includes(mode))return null
 try{
  const key=Uint8Array.from(atob(env.S5_KEY),c=>c.charCodeAt(0))
  const reader=openD1({db:env.DB,ownerId:env.S5_OWNER,key,getChatGPTUser})
  return await reader.read({expected,mode})
 }catch{return null}
}
