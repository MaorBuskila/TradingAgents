import {screen,supplement} from '../v18/context.mjs'
import {current} from './brief.mjs'
import {names,present} from './review.mjs'
import {ROLES,roleAudit,roleRequest} from '../alpaca/agents.mjs'
import {inputs} from '../alpaca/suite.mjs'
import {sample} from '../research13/store.mjs'
import {bundle13} from '../research13/bridge.mjs'

const complete='daily17'
const get=(db,day)=>db.prepare('SELECT digest,snapshot FROM ta_morning14 WHERE day=?').bind(day).first()
const result=b=>({status:b.selected?'complete':'quiet',day:b.day,covered:b.covered,symbol:b.selected,
  comparison:b.context?.comparison,reports:b.analysis?.reports.length??0,regime:b.context?.macro?.summary,reasons:b.top[0]?.reasons,summary:b.analysis?.summary,top:b.top.map(t=>t.symbol),trading_approved:false})
const request=(state,key)=>{
  const {bundle,outputs}=state
  const role=ROLES[Object.keys(outputs).length]
  return {status:'role',key,day:bundle.day,symbol:bundle.symbol,completed:Object.keys(outputs).length,
    request:roleRequest(bundle,role,outputs,bundle.price.priceId)}
}
const labels={news:'חדשות',social:'סנטימנט',fundamentals:'דוחות כספיים'}
function finish(state,audit,now){
  const {b,bundle,outputs,workers}=state
  const gaps=audit.reviewed.filter(r=>r.reasons.length).map(r=>labels[r.id])
  const pm=outputs.portfolio_manager
  const links=[]
  for(const e of bundle.evidence){
    const items=e.data?.items??(e.data?.filing?[e.data.filing]:[])
    for(const item of items.slice(0,3)){
      try{
        const url=new URL(item.url)
        if(url.protocol==='https:'&&!url.username&&!url.password)links.push({url:url.href,label:item.title||item.form||e.ref})
      }catch{}
    }
  }
  // Persist the exact evidence with the completed day for later evaluation.
  return {...b,provenance:{evidence:bundle.evidence,audit:audit.reviewed},analysis:{symbol:b.selected,observedAt:bundle.research.asOf,completedAt:new Date(now).toISOString(),
    rating:pm.rating,summary:pm.executive_summary,counter:outputs.bear,trigger:b.top[0].trigger,
    note:gaps.length?'חסרות ראיות עבור '+gaps.join(', ')+'.':'כל הדוחות כוללים הפניות לראיות.',
    links,supported:audit.supported,priceId:bundle.price.priceId,revision:bundle.revision,
    reports:ROLES.map((id,i)=>({id,label:labels[id]??names[i],body:present(outputs[id]),
      stance:outputs[id]?.rating??outputs[id]?.recommendation??outputs[id]?.action??null,worker:workers[id]}))}}
}

// The authenticated host provides one worker result per call. No date, ticker,
// market inputs or upstream reports are accepted from the caller.
export async function advance(env,args={},deps={}){
  const db=env.DB,now=deps.now??Date.now()
  let b=await (deps.scan??current)(db,now)
  if(b.covered!==50)return {status:'incomplete',day:b.day,missing:b.missing}
  let row=await get(db,b.day)
  if(!row){
    if(Object.keys(args).length)return {error:'stale_step'}
    if(deps.screen||!deps.scan)b=await (deps.screen??screen)(env,b,now)
    let data=b,key=complete
    if(b.selected){
      const collected=await (deps.sample??sample)(env,b.selected)
      if(!['stored','cached'].includes(collected.status))return {error:'research_unavailable',reason:collected.status}
      let bundle=await (deps.bundle??bundle13)(env,b.selected)
      if(bundle.day!==b.day||bundle.symbol!==b.selected||bundle.latest.close!==b.top[0].close||
        Math.abs(bundle.indicators.close_50_sma-b.top[0].ma50)>1e-7)return {error:'snapshot_changed'}
      if(b.context){
        bundle=await (deps.supplement??supplement)(bundle,b)
        const coverage=bundle.research?.community?.posts?.coverage
        if(coverage)b={...b,context:{...b.context,postCoverage:coverage}}
      }
      key='pending17-'+crypto.randomUUID()
      data={b,bundle,outputs:{},workers:{}}
    }
    await db.prepare('INSERT INTO ta_morning14(day,digest,snapshot) VALUES(?,?,?) ON CONFLICT(day) DO NOTHING')
      .bind(b.day,key,JSON.stringify(data)).run()
    row=await get(db,b.day)
  }
  const state=JSON.parse(row.snapshot)
  if(row.digest===complete){
    if(JSON.stringify(b.rows)!==JSON.stringify(state.rows))return {error:'snapshot_changed'}
    return result(state)
  }
  if(!row.digest.startsWith('pending17-'))return {status:'archived',day:b.day}
  const {bundle,outputs,workers}=state
  if(state.b.selected!==bundle.symbol||JSON.stringify(b.rows)!==JSON.stringify(state.b.rows)||
    (await (deps.inputs??inputs)(env,bundle.symbol)).price.priceId!==bundle.price.priceId)return {error:'snapshot_changed'}
  if(!Object.keys(args).length)return request(state,row.digest)
  const {key,role,worker,report}=args
  if(key!==row.digest||role!==ROLES[Object.keys(outputs).length])return {error:'stale_step'}
  if(typeof worker!=='string'||!/^[a-zA-Z0-9_./:-]{1,160}$/.test(worker)||Object.values(workers).includes(worker))
    return {error:'invalid_worker'}
  const schema=request(state,key).request.schema
  if(!report||JSON.stringify(report).length>9000||(schema&&Object.keys(report).some(k=>!Object.hasOwn(schema,k))))
    return {error:'invalid_report'}
  outputs[role]=report
  workers[role]=worker
  const audit=roleAudit(bundle,outputs),check=audit.reviewed.find(r=>r.id===role)
  if(check.reasons.length&&!(Object.hasOwn(labels,role)&&!check.available.length&&check.reasons.join()==='no_supported_citation'))
    return {error:'invalid_report',role,reasons:check.reasons}
  const done=audit.supplied===12, next=done?complete:'pending17-'+crypto.randomUUID()
  const data=done?finish(state,audit,now):state
  const saved=await db.prepare('UPDATE ta_morning14 SET digest=?,snapshot=? WHERE day=? AND digest=? RETURNING day')
    .bind(next,JSON.stringify(data),b.day,key).first()
  if(!saved)return {error:'stale_step'}
  return done?result(data):request(state,next)
}
