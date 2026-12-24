// Site-only operations. Both UI and agent calls read the same verified candle series.
import { SYMBOLS } from './adapter.mjs'
import { historyStatus, readHistory } from './history.mjs'
import { tick, stability, recent } from './daily.mjs'
import { ROLES, agentBundle, roleRequest, roleAudit } from './agents.mjs'

export async function progress(env) {
  const [history,study] = await Promise.all([historyStatus(env),stability(env)])
  return {history,study,trading_approved:false}
}
export async function collect(env) {
  const result = await tick(env)
  const study = await stability(env)
  return {...result,study}
}
export async function windowBars(env,symbol) {
  if (!SYMBOLS.includes(symbol)) throw Error('invalid_symbol')
  const [base,fresh]=await Promise.all([readHistory(env,symbol),recent(env,symbol)])
  const merged = new Map([...base,...fresh].map(row=>[row.day,row]))
  return [...merged.values()].sort((a,b)=>a.day.localeCompare(b.day)).slice(-500)
}
export async function inputs(env,symbol) {
  const bars=await windowBars(env,symbol)
  if(bars.length<500) throw Error('insufficient_history')
  return agentBundle(symbol,bars)
}
export async function roleInput(env,symbol,role,prior={}) {
  if (!ROLES.includes(role) || !prior || typeof prior!=='object' || Array.isArray(prior) ||
    Object.keys(prior).some(k=>!ROLES.includes(k))) throw Error('invalid_request')
  return roleRequest(await inputs(env,symbol),role,prior)
}
export async function dashboard(env,symbol) {
  const [bars,totals,report] = await Promise.all([windowBars(env,symbol),progress(env),
    env.DB.prepare('SELECT symbol,day,completed,conclusion FROM ta_audits WHERE symbol=? ORDER BY day DESC LIMIT 1').bind(symbol).first()])
  const packet = bars.length===500 ? agentBundle(symbol,bars) : null
  return {symbols:SYMBOLS,...totals,packet,bars,audit:report||null}
}

// The first private smoke run is immutable. No machine-generated role output
// is represented as an independently verified fact or a trading instruction.
export async function auditStudy(env,symbol) {
  if(!SYMBOLS.includes(symbol)) throw Error('invalid_symbol')
  const row = await env.DB.prepare('SELECT day,completed,conclusion,reports FROM ta_audits WHERE symbol=? ORDER BY day DESC LIMIT 1').bind(symbol).first()
  if(!row) return null
  const outputs = JSON.parse(row.reports)
  const packet = agentBundle(symbol,await readHistory(env,symbol))
  if(packet.day!==row.day) throw Error('stale_report')
  return {...roleAudit(packet,outputs),outputs}
}
export async function recordPilotRun(env,outputs) {
  const symbol='NVDA'
  if (!outputs || typeof outputs!=='object' || Object.keys(outputs).length!==12 ||
      !ROLES.every(k=>Object.hasOwn(outputs,k)) || JSON.stringify(outputs).length>32000)
    throw Error('invalid_run')
  const packet = agentBundle(symbol,await readHistory(env,symbol))
  const audit = roleAudit(packet,outputs)
  if(packet.day!=='2026-12-23'||audit.supplied!==12||audit.decision!=='Wait'||
     audit.reviewed.some(r=>r.reasons.some(x=>x!=='no_supported_citation') ||
       r.reasons.length && !['fundamentals','social','news'].includes(r.id))) throw Error('invalid_audit')
  const serialized=JSON.stringify(Object.fromEntries(ROLES.map(k=>[k,outputs[k]])))
  await env.DB.prepare('INSERT INTO ta_audits(symbol, day, completed, conclusion, reports) VALUES(?,?,?,?,?) ON CONFLICT(symbol) DO NOTHING')
    .bind(symbol,packet.day,audit.supplied,audit.decision,serialized).run()
  const restored=await auditStudy(env,symbol)
  if(!restored||JSON.stringify(restored.outputs)!==serialized) throw Error('readback_failed')
  return {symbol,day:restored.day,completed:restored.supplied,supported:restored.supported,decision:restored.decision,trading_approved:false}
}
