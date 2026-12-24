import { env } from 'cloudflare:workers'
import { getChatGPTUser } from '../../chatgpt-auth'
import { SYMBOLS } from '../../../lib/alpaca/adapter.mjs'
import { dashboard,auditStudy } from '../../../lib/alpaca/suite.mjs'
export const dynamic='force-dynamic'
const answer=(data:unknown,status=200)=>Response.json(data,{status,headers:{
 'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','X-Robots-Tag':'noindex'
}})
export async function GET(request:Request) {
  if(!import.meta.env.DEV && !await getChatGPTUser()) return answer({error:'sign_in_required'},401)
  const q=new URL(request.url).searchParams
  const symbol=q.get('symbol')??''
  if(q.size!==1||!SYMBOLS.includes(symbol))return answer({error:'invalid_symbol'},400)
  try {
    const view=await dashboard(env,symbol)
    const review=view.audit?await auditStudy(env,symbol):null
    return answer({...view,review})
  }catch{return answer({error:'study_unavailable'},503)}
}
