import {env} from 'cloudflare:workers'
import {getChatGPTUser} from '../../chatgpt-auth'
import {emptyBody} from '../../../lib/alpaca/empty'
import {SYMBOLS} from '../../../lib/alpaca/adapter.mjs'
import {sample,profile,coverage,evidenceFor,reserved} from '../../../lib/research13/store.mjs'
import {community,baseline,cachedNews} from '../../../lib/research13/supplement.mjs'
import {bundle13} from '../../../lib/research13/bridge.mjs'
export const dynamic='force-dynamic'
const answer=(data:unknown,status=200)=>Response.json(data,{status,headers:{
  'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','X-Robots-Tag':'noindex'
}})
// Only on the owner-only Site. Dispatch enforces access and consumes service authorization.
function service(r:Request){
  return !import.meta.env.DEV && r.headers.get('X-TA-Check')==='1' && !r.headers.has('origin') && !r.headers.has('sec-fetch-site')
}
function requestOK(r:Request){
  return r.headers.get('content-type')==='application/json'&&r.headers.get('content-length')==='110583'
}
export async function POST(r:Request){
  const q=new URL(r.url).searchParams
  const symbol=q.get('symbol')??''
  if(!service(r)||q.size!==1)return answer({error:'invalid_request'},400)
  if(q.get('job')==='headlines'&&r.headers.get('content-type')==='application/json'&&r.headers.get('content-length')==='222759'){
    try{return answer(await cachedNews(env,await r.arrayBuffer()))}catch{return answer({error:'invalid_manifest'},400)}
  }
  if(q.get('job')==='baseline'&&requestOK(r)){
    try{return answer(await baseline(env,await r.arrayBuffer()))}catch{return answer({error:'invalid_manifest'},400)}
  }
  if(!await emptyBody(r))return answer({error:'unexpected_body'},400)
  if(q.get('job')==='community'){
    if(reserved(Date.now()))return answer({status:'price_window'})
    try{return answer(await community(env))}catch{return answer({error:'community_failed'},503)}
  }
  if(!SYMBOLS.includes(symbol))return answer({error:'invalid_request'},400)
  try{return answer(await sample(env,symbol))}catch{return answer({error:'research_write_failed'},503)}
}
export async function GET(r:Request){
  if(!service(r)&&!import.meta.env.DEV&&!await getChatGPTUser())return answer({error:'sign_in_required'},401)
  const q=new URL(r.url).searchParams
  const symbol=q.get('symbol')??''
  try{
    if(q.size===2&&SYMBOLS.includes(symbol)&&q.get('input')==='1')return answer(await bundle13(env,symbol))
    if(q.size===0)return answer(await coverage(env))
    if(q.size!==1||!SYMBOLS.includes(symbol))return answer({error:'invalid_request'},400)
    const report=await profile(env,symbol)
    return answer({symbol,report,eligible:evidenceFor(report).map(e=>e.role)})
  }catch{return answer({error:'research_read_failed'},503)}
}
