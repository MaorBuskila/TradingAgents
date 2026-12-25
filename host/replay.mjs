// Replay of two synthetic, host-mediated responses. No model or network.
import native from '../native241.mjs'
import {run} from './bridge.mjs'
export default {async test(){
  await native.test()
  const result=await run(async(request,n)=>{
    if(n===1 && request.tools.some(t=>t.function.name==='calc'))
      return {tool:'calc',expression:'(96-128)/128*100'}
    const msg=request.messages.at(-1)
    if(n!==2 || msg.role!=='tool' || msg.tool_call_id!=='call_1' ||
       !msg.content.includes('[e1] calc') || !msg.content.includes('value: -25'))
      throw Error('Tool result or evidence mismatch')
    return {text:'הירידה המרבית הייתה 25% מהשיא של 128 לשפל של 96 [e1].'}
  })
  if(result.calls!==2 || result.evidence!==1 || !result.answer.includes('[e1]'))
    throw Error('Incomplete turn')
  console.log(result)
}}
