import {env} from 'cloudflare:workers'
import {current} from '../../../lib/morning14/brief.mjs'
import {screen,supplement} from '../../../lib/v18/context.mjs'
import {bundle13} from '../../../lib/research13/bridge.mjs'
import {SYMBOLS} from '../../../lib/alpaca/adapter.mjs'
export const dynamic='force-dynamic'
// Diagnostic snapshot only. Never calls the daily writer.
export async function POST(r:Request){
  const send=(v:unknown,status=200)=>Response.json(v,{status,headers:{'Cache-Control':'private, no-store'}})
  if(import.meta.env.DEV||r.headers.get('X-TA-Check')!=='1'||r.headers.has('origin')||
    r.headers.has('sec-fetch-site')||r.headers.get('content-type')!=='application/json'||
    !(Number(r.headers.get('content-length'))>0&&Number(r.headers.get('content-length'))<=80))
    return send({error:'invalid_request'},400)
  try{
    const {detail}=await r.json() as {detail?:boolean}
    const now=Date.now()
    const b=await screen(env,await current(env.DB,now),now)
    const bundle=detail&&SYMBOLS.includes(b.selected)?await supplement(await bundle13(env,b.selected),b):null
    return send({preview:true,b,bundle})
  }catch{return send({error:'preview_unavailable'},503)}
}
