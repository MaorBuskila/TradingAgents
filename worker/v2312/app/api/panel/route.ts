import { emptyBody } from '../../../lib/alpaca/empty'
import { env } from 'cloudflare:workers'
import { panel } from '../../../lib/alpaca/ledger.mjs'
import { getChatGPTUser } from '../../chatgpt-auth'

export const dynamic = 'force-dynamic'
const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'X-Robots-Tag': 'noindex' }

async function serve(request: Request, run: boolean) {
  // The host is owner-only. No cross-origin POSTs or anonymous checks.
  if (!import.meta.env.DEV && !await getChatGPTUser()) {
    return Response.json({ error: 'sign_in_required' }, { status: 401, headers })
  }
  if (run && (request.headers.get('X-TA-Check') !== '1' ||
      request.headers.get('Sec-Fetch-Site') === 'cross-site' ||
      !(await emptyBody(request)) || new URL(request.url).search)) {
    return Response.json({ error: 'invalid_request' }, { status: 400, headers })
  }
  // Preview can read the local migration but never receives provider secrets.
  const context = import.meta.env.DEV ? { DB: env.DB } : env
  return Response.json(await panel(context, run), { headers })
}
export function GET(request: Request) { return serve(request, false) }
export function POST(request: Request) { return serve(request, true) }
