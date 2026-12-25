// Status and typed fields only. No account, credential, response headers or error bodies.
const num=x=>Number.isFinite(x)?x:null
const date=x=>typeof x==='string'&&/^\d{4}-\d\d-\d\d(T[\d:.+Z-]+)?$/.test(x)?x:null
const pick=(x,values)=>values.includes(x)?x:null
const usagePath='/account/usage?limit=1'
function quota(account){
  const pools={}
  for(const p of account?.pools??[]){
    if(!['ai','data'].includes(p.id))continue
    const allowance=num(p.allowance),used=num(p.used),held=num(p.held)
    pools[p.id]={allowance,used,held,remaining:[allowance,used,held].includes(null)?null:Math.max(0,allowance-used-held),reset:date(p.resets_at)}
  }
  return {minute:num(account?.rate_limit_per_minute),pools}
}
export async function inspectTauric(env,send=fetch){
  const key=env.TAURIC_KEY?.trim()
  const report={symbol:'NVDA',checkedAt:new Date().toISOString(),http:{},trading_approved:false}
  if(!key)return {...report,error:'missing_credentials'}
  async function get(name,path){
    try{
      const r=await send('https://api.tauric.ai/v1'+path,{method:'GET',headers:{Authorization:'Bearer '+key,Accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(9000)})
      report.http[name]=r.status
      if(r.ok)return await r.json()
    }catch{report.http[name]??=0}
    return null
  }
  const who=await get('identity','/auth/whoami')
  if(!who)return {...report,error:'identity_unavailable'}
  report.tier=pick(who.tier,['standard','enterprise'])
  report.entitlements=['data','ai','mcp','sessions'].filter(x=>Array.isArray(who.entitlements)&&who.entitlements.includes(x))
  report.before=quota((await get('before',usagePath))?.account)
  if(!report.entitlements.includes('data')||!(report.before.pools.data?.remaining>=2))return {...report,error:'insufficient_or_unknown_data_budget'}
  const [q,h]=await Promise.all([get('quote','/securities/NVDA/quote'),get('history','/securities/NVDA/history?interval=1d&start=2026-12-23&end=2026-12-24&limit=2')])
  const valid=r=>r?.instrument?.key==='security:NVDA'&&r.instrument.currency==='USD'
  const basis=r=>pick(r.price_basis,['unadjusted','split_dividend_adjusted'])
  if(valid(q))report.quote={price:num(q.price),day:date(q.session_date),at:date(q.price_time),stale:pick(q.stale,[true,false]),basis:basis(q)}
  if(valid(h)&&Array.isArray(h.data))report.history={basis:basis(h),bars:h.data.filter(b=>['2026-12-23','2026-12-24'].includes(b.date)).map(b=>({date:date(b.date),open:num(b.open),high:num(b.high),low:num(b.low),close:num(b.close),volume:num(b.volume),status:pick(b.status,['settled','unsettled']),complete:pick(b.session_complete,[true,false])}))}
  report.after=quota((await get('after',usagePath))?.account)
  if(!(report.quote?.price>0)||report.history?.bars.length!==2||new Set(report.history.bars.map(b=>b.date)).size!==2||!report.history.bars.every(b=>b.close>0&&b.volume!==null)||!report.after.pools.data)report.error='partial_or_invalid'
  return report
}
