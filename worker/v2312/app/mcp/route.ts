import { env } from 'cloudflare:workers'
import { handleMcp } from '../../lib/alpaca/mcp.mjs'
export const dynamic = 'force-dynamic'
export function POST(request: Request) {
  return handleMcp(request, import.meta.env.DEV ? { DB: env.DB } : env)
}
