import { emptyBody } from '../../../lib/alpaca/empty'
import { env } from 'cloudflare:workers'
import { panel } from '../../../lib/alpaca/ledger.mjs'

export const dynamic = 'force-dynamic'

// Sites dispatch authenticates access before this private Site receives a
// request. It consumes its service credential, without a visitor identity.
// The private service can run ONLY the fixed study. No quote values, account
// data, request arguments or exception strings ever leave through this route.
const headers = { 'Cache-Control': 'private, no-store', 'X-Robots-Tag':'noindex' }
async function verify(request: Request, run: boolean) {
  if (import.meta.env.DEV || request.headers.get('X-TA-Check') !== '1' ||
      request.headers.has('origin') || request.headers.has('sec-fetch-site') ||
      !(await emptyBody(request)) || new URL(request.url).search) {
    return Response.json({error:'invalid_request'}, {status:400, headers})
  }
  const prior = await panel(env, false)
  const result = run && !prior.error && prior.last?.status !== 'ok' ? await panel(env, true) : prior
  const {keyReady, secretReady, storageReady, symbols, last, error} = result
  const received = new Set<string>((last?.rows || []).map((r:{symbol:string}) => r.symbol))
  return Response.json({keyReady,secretReady,storageReady,symbols,error,
    last:last && {status:last.status, reason:last.reason, asOf:last.asOf,
      requests:last.requests, day:last.day, rows:[...received],
      missing:symbols.filter((s:string)=>!received.has(s))}}, {headers})
}
export function GET(request: Request) { return verify(request,false) }
export function POST(request: Request) { return verify(request,true) }
