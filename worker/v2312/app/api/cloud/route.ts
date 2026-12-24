import { env } from 'cloudflare:workers'
import { emptyBody } from '../../../lib/alpaca/empty'
import { SYMBOLS } from '../../../lib/alpaca/adapter.mjs'
import { backfill, historyStatus, readHistory } from '../../../lib/alpaca/history.mjs'

import {collect,progress,inputs,recordPilotRun,auditStudy,dashboard} from '../../../lib/alpaca/suite.mjs'

export const dynamic = 'force-dynamic'
const json = (obj:unknown,status=200) => Response.json(obj, {status, headers:{
  'Cache-Control':'private, no-store','X-Robots-Tag':'noindex','X-Content-Type-Options':'nosniff',
}})

// Sites dispatch authenticates the private Site service. Never change this
// audience to public. No vendor credentials in the job, URL, result or logs.
async function cloud(request:Request, write:boolean) {
  const q = new URL(request.url).searchParams
  const job = q.get('job')
  const upload = job==='audit' && write && q.size===1
  if (import.meta.env.DEV || request.headers.get('X-TA-Check') !== '1' ||
      request.headers.has('origin') || request.headers.has('sec-fetch-site') ||
      (!upload && !await emptyBody(request)) || [...q.keys()].some(k=>q.getAll(k).length!==1))
    return json({error:'invalid_request'},400)
  const group = q.get('group') || ''
  try {
    if (q.size===1) {
      if (write && job==='tick') return json(await collect(env))
      if (!write && job==='progress') return json(await progress(env))
      if (!write && job==='audit') return json(await auditStudy(env,'NVDA'))
      if (upload) {
        // Accept only the reviewed NVDA integration test. Idempotent storage.
        if (request.headers.get('content-length')!=='10257' ||
          request.headers.get('content-type')!=='application/json') return json({error:'invalid_run'},400)
        const bytes = await request.arrayBuffer()
        const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),
          v=>v.toString(16).padStart(2,'0')).join('')
        if (digest!=='8e4d550693010b0eb5d13da926f71d3f0651e27b5ad59936f11e98af1f50f0fa')
          return json({error:'invalid_run'},400)
        return json(await recordPilotRun(env,JSON.parse(new TextDecoder().decode(bytes))))
      }
    }
    const symbol=q.get('symbol')??''
    if (q.size===2 && !write && SYMBOLS.includes(symbol)) {
      if(job==='packet')return json(await inputs(env,symbol))
      if(job==='study')return json(await dashboard(env,symbol))
    }
    if (q.size===1 && !write && job==='history') return json(await historyStatus(env))
    if (q.size===2 && /^[0-9]$/.test(group)) {
      if (write && job==='history') return json(await backfill(env,Number(group)))
      if (!write && job==='series') {
        const symbols=SYMBOLS.slice(+group*5,+group*5+5)
        const result=await Promise.all(symbols.map(async symbol=>[symbol,await readHistory(env,symbol)]))
        return json({group:Number(group),series:Object.fromEntries(result)})
      }
    }
    return json({error:'invalid_operation'},400)
  } catch { return json({error:'study_unavailable'},503) }
}
export function GET(request:Request){return cloud(request,false)}
export function POST(request:Request){return cloud(request,true)}
