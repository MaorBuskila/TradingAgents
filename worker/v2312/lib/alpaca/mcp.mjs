import {storedPerformance,performanceReport} from '../v20/service.mjs'
import {advance} from '../morning14/daily17.mjs'
const daily17='advance_v2317_brief'
// Sites verifies private Site access. Only an identified Site caller may read
// the development ledger, request a session check or prepare research inputs.
import { panel } from './ledger.mjs'
import { SYMBOLS } from './adapter.mjs'
import { ROLES } from './agents.mjs'
import { progress, collect, inputs, roleInput } from './suite.mjs'

import {bundle13,role13} from '../research13/bridge.mjs'
import {coverage,sample} from '../research13/store.mjs'
const panel13='get_v2313_coverage',agent13='get_v2313_agent_inputs',single13='get_v2313_role_input',run13='collect_v2313_research'
const schema = { type:'object', properties:{}, additionalProperties:false }
const read = 'get_dev_alpaca_panel'
const check = 'check_dev_alpaca_50'
const performance20='get_v2320_performance'
const statusTool = 'get_v2312_progress'
const collectTool = 'collect_v2312_session'
const inputsTool = 'get_v2312_agent_inputs'
const roleTool = 'get_v2312_role_input'
const readOnly = { readOnlyHint:true, openWorldHint:false }
const ticker = {type:'string',enum:SYMBOLS}
const role = {type:'string',enum:ROLES}
const priceId={type:'string',pattern:'^[0-9a-f]{64}$',description:'Pass price.priceId from the corresponding agent inputs for all 12 roles. Restart on price_snapshot_changed.'}
const prior = {type:'object',description:'Previous role outputs keyed by role ID for this symbol and day. Never send credentials.',
  properties:Object.fromEntries(ROLES.map(key=>[key,{anyOf:[{type:'string'},{type:'object'}]}])),
  additionalProperties:false}
const tools = [
  { name:read, description:'Read private development readiness, latest attempt, and latest available daily OHLCV for the fixed 50 US stocks on 2026-12-23. No provider request.',
    inputSchema:schema, annotations:{ readOnlyHint:true, openWorldHint:false } },
  { name:check, description:'Request raw historical SIP bars from Alpaca for 50 fixed US symbols on 2026-12-23 and update the private development diagnostic. No trading or scheduling.',
    inputSchema:schema, annotations:{ readOnlyHint:false, destructiveHint:false, openWorldHint:true } },
  { name:statusTool, description:'Read TradingAgents Dev v23.12 stored history coverage, technical walk-forward summary and daily mode. Use after collection to verify the saved result. No market data requests.',
    inputSchema:schema, annotations:readOnly },
  { name:collectTool, description:'Scheduled cloud check. Call once with no arguments. The Site collects one late 50-symbol Alpaca SIP snapshot per trading session from the actual New York clock, saves results and suppresses repeats. Outside-window and not-due responses require no action. No historical backfill or orders.',
    inputSchema:schema, annotations:{readOnlyHint:false,destructiveHint:false,openWorldHint:true} },
  { name:inputsTool, description:'Get historical technical evidence, latest bar, nine indicators and the ordered 12-role research plan from stored bars for one symbol. No provider requests or orders.',
    inputSchema:{...schema,properties:{symbol:ticker},required:['symbol']},annotations:readOnly },
  { name:roleTool, description:'Prepare input for a single Maor research role. Get the ordered graph from get_v2312_agent_inputs first, then pass prior reports for all preceding roles of this symbol and session. Returns research material only.',
    inputSchema:{...schema,properties:{symbol:ticker,role,prior,priceId},required:['symbol','role','priceId']},annotations:readOnly },
  {name:panel13,description:'Read last stored research coverage on 50 stocks. Research snapshots only. No provider requests.',
    inputSchema:schema,annotations:readOnly},
  {name:agent13,description:'Get current Maor evidence for a single stock. Separate news and filings from historical bars, external estimates from verified sentiment, and timestamps from the current decision.',
    inputSchema:{...schema,properties:{symbol:ticker},required:['symbol']},annotations:readOnly},
  {name:single13,description:'Read role-specific v23.13 research. Use prior outputs for this ticker from the same research run only. No orders.',
    inputSchema:{...schema,properties:{symbol:ticker,role,prior,priceId},required:['symbol','role','priceId']},annotations:readOnly},
  {name:run13,description:'On-demand, collect free research for one fixed stock in private Dev only. Separate from price study. Does not schedule further work, trade, or accept dates.',
    inputSchema:{...schema,properties:{symbol:ticker},required:['symbol']},annotations:{readOnlyHint:false,destructiveHint:false,openWorldHint:true}},
  {name:daily17,description:'Private Dev morning brief. Call with no arguments to start or resume. For each role pass key, role ID, actual worker ID and reportJson (JSON-encoded string or schema object). Saves one checkpoint. No orders.',
    inputSchema:{...schema,properties:{key:{type:'string'},role,worker:{type:'string'},reportJson:{type:'string'}}},
    annotations:{readOnlyHint:false,destructiveHint:false,openWorldHint:true}},
  {name:performance20,description:'Private technical replay and aggregate decision outcomes at 5, 20 and 60 sessions. Reads SPY and QQQ raw prices from Alpaca. No trades or database writes.',
    inputSchema:schema,annotations:{readOnlyHint:true,openWorldHint:true}},
]
const headers = { 'Cache-Control':'private, no-store', 'X-Content-Type-Options':'nosniff' }
const json = obj => Response.json(obj,{headers})
const fault = (id,code,message) => json({jsonrpc:'2.0',id,error:{code,message}})
const ok = (id,result) => json({jsonrpc:'2.0',id,result})
const record = v => v !== null && typeof v === 'object' && !Array.isArray(v)
const output = (id,data) => ok(id,{
  content:[{type:'text', text:JSON.stringify(data)}], isError:Boolean(data.error),
})

const safeErrors = new Set(['upstream_reports_required','missing_credentials','history_unavailable',
  'price_review_required','price_snapshot_changed','insufficient_history','short_history','invalid_symbol','invalid_role','invalid_request','storage_unavailable',
  'calendar_unavailable','access_denied','missing_symbols','too_early','invalid_response',
  'invalid_pagination','duplicate_bar','transport_unavailable','rate_limited','http_error',
  'provider_error','timeout','window_expired','diagnostic_unavailable'])
function errorCode(code) {
  if (code==='upstream reports required') return 'upstream_reports_required'
  if (code==='500 daily bars and an in-universe symbol are required') return 'insufficient_history'
  return safeErrors.has(code) ? code : 'diagnostic_unavailable'
}
function validArguments(name, args={}) {
  if (!record(args)) return false
  if(name===daily17)return Object.keys(args).length===0||(Object.keys(args).length===4&&
    ['key','role','worker','reportJson'].every(k=>typeof args[k]==='string')&&ROLES.includes(args.role))
  if ([read,check,statusTool,collectTool,panel13,performance20].includes(name)) return Object.keys(args).length===0
  if (!SYMBOLS.includes(args.symbol)) return false
  if ([inputsTool,agent13,run13].includes(name)) return Object.keys(args).length===1
  if (![roleTool,single13].includes(name) || !ROLES.includes(args.role) ||
      Object.keys(args).some(k=>!['symbol','role','prior','priceId'].includes(k))) return false
  if(typeof args.priceId!=='string'||!/^[0-9a-f]{64}$/.test(args.priceId))return false
  return args.prior===undefined || (record(args.prior) &&
    Object.entries(args.prior).every(([key,v])=>ROLES.includes(key) &&
      (typeof v==='string' || (record(v) && Object.values(v).every(x=>
        x===null || typeof x==='string' || Number.isFinite(x))))))
}

async function readRpc(request) {
  const limit = 32 * 1024
  if (!request.body || Number(request.headers.get('content-length')) > limit) throw Error()
  const reader = request.body.getReader()
  const decoder = new TextDecoder('utf-8', {fatal:true})
  let size = 0, text = ''
  try {
    while (true) {
      const {done,value} = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > limit) throw Error()
      text += decoder.decode(value,{stream:true})
    }
    return JSON.parse(text + decoder.decode())
  } finally {
    reader.cancel().catch(()=>{})
  }
}

export async function handleMcp(request,env) {
  if (request.method !== 'POST') return new Response(null,{status:405,headers:{...headers,Allow:'POST'}})
  let message
  try { message = await readRpc(request) }
  catch { return fault(null,-32700,'Parse error') }
  if (!record(message) || message.jsonrpc !== '2.0' || typeof message.method !== 'string' ||
      !(Number.isSafeInteger(message.id) || (typeof message.id === 'string' && message.id.length <= 512))) {
    return fault(null,-32600,'Invalid Request')
  }
  const {id,method,params} = message
  if (method === 'server/discover') {
    return ok(id,{supportedVersions:['2026-07-28'],capabilities:{tools:{}}})
  }
  if (method === 'tools/list') return ok(id,{tools})
  if (method !== 'tools/call') return fault(id,-32601,'Method not found')
  if (!request.headers.get('oai-authenticated-user-id')?.trim()) {
    return new Response(null,{status:401,headers})
  }
  if (!record(params) || Object.keys(params).some(k=> !['name','arguments','_meta'].includes(k)) ||
      !validArguments(params.name,params.arguments)) {
    return fault(id,-32602,'Expected a listed tool and its declared arguments')
  }
  const {symbol,role,prior,priceId} = params.arguments ?? {}
  const run = params.name === check
  try {
    // A scheduled call never forwards the RPC body to the clock or transport.
    if(params.name===performance20){
      const {report,ledger,benchmarkError}=await performanceReport(env)
      return output(id,{report,benchmarkError,summary:ledger.summary,decisions:ledger.entries.length,
        excluded:ledger.excluded,quiet:ledger.quiet,trading_approved:false})
    }
    if(params.name===daily17){
      const a=params.arguments??{}
      return output(id,await advance(env,a.role?{key:a.key,worker:a.worker,role:a.role,report:JSON.parse(a.reportJson)}:{}))
    }
    if (params.name===panel13) return output(id,await coverage(env))
    if (params.name===agent13) return output(id,await bundle13(env,symbol))
    if (params.name===single13) return output(id,await role13(env,symbol,role,prior,priceId))
    if (params.name===run13) return output(id,await sample(env,symbol))
    if (params.name===statusTool) {
      const status=await progress(env)
      if(status.history.complete===SYMBOLS.length){
        try{status.performance=await storedPerformance(env.DB)}
        catch{status.performance={status:'unavailable'}}
      }
      return output(id,status)
    }
    if (params.name===collectTool) {
      const data = await collect(env)
      const failed = data.jobs.find(job=>['failed','storage_unavailable'].includes(job.status))
      const reason = failed ? failed.error || failed.status :
        ['calendar_unavailable','storage_unavailable'].includes(data.status) ? data.status : null
      return output(id,reason ? {...data,error:errorCode(reason)} : data)
    }
    if (params.name===inputsTool) return output(id,await inputs(env,symbol))
    if (params.name===roleTool) return output(id,await roleInput(env,symbol,role,prior,priceId))
    const data = await panel(env,run)
    const error = data.error || ((!data.keyReady || !data.secretReady) ? 'missing_credentials'
      : run ? (data.last ? data.last.reason : 'no_result') : null)
    return output(id,{ ...data,error })
  } catch (e) {
    return output(id,{error:errorCode(e?.message)})
  }
}
