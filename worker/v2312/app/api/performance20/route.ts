import {env} from 'cloudflare:workers'
import {getChatGPTUser} from '../../chatgpt-auth'
import {performanceReport} from '../../../lib/v20/service.mjs'
export const dynamic='force-dynamic'
const answer=(data:unknown,status=200)=>Response.json(data,{status,headers:{
 'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','X-Robots-Tag':'noindex'
}})
export async function GET(request:Request){
  if(!import.meta.env.DEV&&!await getChatGPTUser())return answer({error:'sign_in_required'},401)
  if(new URL(request.url).search)return answer({error:'invalid_query'},400)
  try{return answer(await performanceReport(env))}
  catch{return answer({error:'performance_unavailable'},503)}
}
