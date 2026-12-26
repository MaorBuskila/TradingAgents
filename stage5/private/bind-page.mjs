// In-memory v21 server page overlay, used together with stage4c/bind.mjs.
// Only the host sets mode and the owner. No query parameter selects a private date.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
export function bindPage(source) {
  assert.equal(createHash('sha256').update(source).digest('hex'),'7132f58688f4373ca0fa8a87dcb8ae07b676b9f184def4406360659dd4a7f15f')
  return `import {getChatGPTUser} from './chatgpt-auth'
import {openD1} from './stage5/d1.mjs'
`+source.replace('  return <WatchCenter today=',`
  let snapshot=null
  const policy=env as typeof env & {S5_MODE?:string,S5_OWNER?:string,S5_KEY?:string}
  if(!day && watch?.expected && (policy.S5_MODE==='portfolio'||policy.S5_MODE==='five') &&
    policy.S5_OWNER && policy.S5_KEY){
    try {
      const key=Uint8Array.from(atob(policy.S5_KEY),x=>x.charCodeAt(0))
      const archive=openD1({db:env.DB,getChatGPTUser,ownerId:policy.S5_OWNER,key})
      snapshot=await archive.read({expected:watch.expected,mode:policy.S5_MODE})
    } catch { snapshot=null }
  }
  return <WatchCenter snapshot={snapshot} today=`)
}
