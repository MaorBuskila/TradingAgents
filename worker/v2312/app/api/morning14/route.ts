import {SYMBOLS} from '../../../lib/alpaca/adapter.mjs'
import {env} from 'cloudflare:workers'
import {getChatGPTUser} from '../../chatgpt-auth'
import {brief,saveReviewed,stockReview} from '../../../lib/morning14/review.mjs'
export const dynamic='force-dynamic'
const answer=(body:unknown,status=200)=>Response.json(body,{status,headers:{
  'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','X-Robots-Tag':'noindex'
}})
// Private access is enforced at Sites dispatch before this route, as in /api/research13.
function service(r:Request){
  return !import.meta.env.DEV && r.headers.get('X-TA-Check')==='1' && !r.headers.has('origin') && !r.headers.has('sec-fetch-site')
}
export async function GET(r:Request){
  if(!service(r)&&!import.meta.env.DEV&&!await getChatGPTUser())return answer({error:'sign_in_required'},401)
  const q=new URL(r.url).searchParams,day=q.get('day')
  const symbol=q.get('symbol')
  if(symbol!==null){
    if(q.size!==1||!SYMBOLS.includes(symbol))return answer({error:'invalid_symbol'},400)
    try{return answer({symbol,review:await stockReview(env.DB,symbol)})}
    catch{return answer({error:'stock_review_unavailable'},503)}
  }
  if(q.size && (q.size!==1||!day||!/^\d{4}-\d\d-\d\d$/.test(day)))return answer({error:'invalid_day'},400)
  try{
    const data=await brief(env.DB,day)
    return data?answer(data):answer({error:'no_brief'},404)
  }catch{return answer({error:'brief_unavailable'},503)}
}
export async function POST(r:Request){
  if(!service(r)||new URL(r.url).search||r.headers.get('content-type')!=='application/json'||
    r.headers.get('content-length')!=='25118')return answer({error:'invalid_request'},400)
  try{return answer(await saveReviewed(env.DB,await r.arrayBuffer()))}
  catch{return answer({error:'snapshot_rejected'},409)}
}
