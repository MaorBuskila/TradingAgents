import { SYMBOLS } from './adapter.mjs'
import { DAYS, validTime, windowOf, barFor } from './daily.mjs'
import { decode } from './history.mjs'

// Closed sessions with a published collection window, even if a job failed.
// Never fall back to comparing non-consecutive trading days.
export function eligible(now) {
  const days=['2026-12-22','2026-12-23']
  if(now<Date.parse(DAYS[0]) || now>=Date.parse('2028-01-02'))throw Error('outside_calendar')
  const upper=Math.min(now,Date.parse('2027-12-31'))
  for(let d=Date.parse(DAYS[0]);d<=upper;d+=86400000){
    const date=new Date(d).toISOString().slice(0,10)
    const window=windowOf(date,'early')
    if(window && window.start<=now)days.push(date)
  }
  return days
}

// Project samples in memory. Pick the most recent eligible correction per symbol.
// No network requests, locks, write operations, trial counters or catch-up jobs.
export function sessions(now){
  const days=eligible(now)
  return {day:days.at(-1),previous:days.at(-2)}
}

export function project(history,samples,now,checks={}) {
  const days=eligible(now)
  const records=new Map(), base=Object.create(null)
  for(const {symbol,bars} of history) {
    if(!SYMBOLS.includes(symbol))continue
    try {
      const a=decode(bars)
      if(a.length===500 && a.at(-1).day==='2026-12-23')base[symbol]=a
    } catch { /* omit the invalid ticker */ }
  }
  for(const {day,phase,payload} of samples){
    if(!payload)continue
    const tries=JSON.parse(payload)
    for(const {started,captured,requests,error,bars} of tries){
      const stamp=Date.parse(captured)
      if(!(requests>0) || (error && error!=='missing_symbols') ||
         !(stamp<=now) || !validTime(day,phase,started,captured))continue
      for(const [s,b] of Object.entries(bars||{})){
        if(!base[s])continue
        const key=day+'/'+s
        const list=records.get(key)??[]
        records.set(key,list)
        try{list.push({stamp,b:barFor(day,b)})}catch{list.push({stamp,b:null})}
      }
    }
  }

  for(const symbol of Object.keys(base)){
    const issues=[], revisions=[], warnings=[]
    for(const day of days.slice(2)){
      const list=records.get(day+'/'+symbol)?.sort((a,b)=>b.stamp-a.stamp)
      const latest=list?.[0], prior=list?.[1]
      if(!latest?.b){
        issues.push({day,reason:list?'invalid_bar':'missing_session'})
        continue
      }
      const bar=latest.b
      if(prior?.b){
        const changed=['open','high','low','close','volume'].filter(k=>bar[k]!==prior.b[k])
        if(changed.length) revisions.push({day,changed})
        if(changed.some(k=>latest.stamp===prior.stamp ||
          Math.abs(bar[k]-prior.b[k]) >= prior.b[k]*(k==='volume'?0.10:0.0025))){
          issues.push({day,reason:changed.length===1&&changed[0]==='volume'?'volume_revision':'material_revision'})
        }
      }
      const prev=base[symbol].at(-1)
      const average=base[symbol].slice(-20).reduce((sum,b)=>sum+b.volume,0)/20
      if(bar.volume>10*average || bar.volume<average/20)
        warnings.push({day,reason:'unusual_volume'})
      if(Math.abs(bar.close-prev.close)>=0.4*prev.close)
        issues.push({day,reason:'check_corporate_action'})
      base[symbol].push(bar)
    }
    base[symbol]=base[symbol].slice(-500)
    checks[symbol]={volumeOnly:issues.length>0&&issues.every(i=>i.reason==='volume_revision'),issues,revisions,warnings,status:issues.length?'review':'ok',independentConfirmation:false}
  }
  return base
}

// One read-only snapshot for the brief, chart and agent paths.
export async function snapshot(db,now,symbol){
  if(symbol!==undefined&&!SYMBOLS.includes(symbol))throw Error('invalid_symbol')
  const pair=sessions(now)
  const [history,samples]=await db.batch([
    symbol ? db.prepare('SELECT symbol,bars FROM ta_history WHERE symbol=?').bind(symbol)
      : db.prepare('SELECT symbol,bars FROM ta_history LIMIT 51'),
    db.prepare('SELECT day,phase,payload FROM ta_samples WHERE day BETWEEN ? AND ? ORDER BY day DESC').bind(DAYS[0],pair.day)
  ])
  if(!history.success||!samples.success)throw Error('snapshot_failed')
  const checks={}
  const bySymbol=project(history.results,samples.results,now,checks)
  return {pair,bySymbol,checks}
}
