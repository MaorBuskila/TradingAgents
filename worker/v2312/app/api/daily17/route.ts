import {env} from 'cloudflare:workers'
import {advance} from '../../../lib/morning14/daily17.mjs'
export const dynamic='force-dynamic'
export async function POST(r:Request){
  const send=(data:unknown,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'private, no-store'}})
  if(import.meta.env.DEV||r.headers.get('X-TA-Check')!=='1'||r.headers.has('origin')||
    r.headers.has('sec-fetch-site')||r.headers.get('content-type')!=='application/json'||
    !(Number(r.headers.get('content-length'))>0&&Number(r.headers.get('content-length'))<=50000))
    return send({error:'invalid_request'},400)
  try{
    const body=await r.json() as Record<string,unknown>
    if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).some(k=>!['key','role','worker','report'].includes(k)))
      return send({error:'invalid_request'},400)
    return send(await advance(env,body))
  }catch{return send({error:'daily_unavailable'},503)}
}
