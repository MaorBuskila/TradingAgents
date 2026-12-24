import { SYMBOLS } from '../alpaca/adapter.mjs'
import { DAYS, validTime, windowOf, barFor } from '../alpaca/daily.mjs'
import { scan } from './scan.mjs'

// Closed sessions with a published collection window, even if a job failed.
// Never fall back to comparing non-consecutive trading days.
export function sessions(now) {
  const days=['2026-12-22','2026-12-23']
  if(now<Date.parse(DAYS[0]) || now>=Date.parse('2028-01-02'))throw Error('outside_calendar')
  const upper=Math.min(now,Date.parse('2027-12-31'))
  for(let d=Date.parse(DAYS[0]);d<=upper;d+=86400000){
    const date=new Date(d).toISOString().slice(0,10)
    const window=windowOf(date,'early')
    if(window && window.start<=now)days.push(date)
  }
  return {day:days.at(-1),previous:days.at(-2)}
}

// Project samples in memory. Pick the most recent eligible correction per symbol.
// No network requests, locks, write operations, trial counters or catch-up jobs.
export function project(history,samples,now) {
  const records=new Map(), base=Object.create(null)
  for(const {symbol,bars} of history) {
    if(!SYMBOLS.includes(symbol))continue
    try {
      const a=JSON.parse(bars)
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
        if(records.has(key)&&records.get(key).stamp>=stamp)continue
        try{records.set(key,{s,stamp,b:barFor(day,b)})}catch{records.set(key,{s,stamp,b:null})}
      }
    }
  }
  for(const {s,b} of records.values())if(b)base[s].push(b)
  for(const s of Object.keys(base))base[s]=base[s].sort((a,b)=>a.day.localeCompare(b.day)).slice(-500)
  return base
}

function narrative(r) {
  const up=r.pct>0, above=r.close>=r.ma50, price='$'+r.ma50.toFixed(2)
  const vol=Math.round(r.volRatio*100)+'%'
  const direction=above?'מעל':'מתחת'
  const crossing=r.cross?(above?'המניה חצתה כלפי מעלה את ממוצע 50 הימים':'המניה ירדה מתחת לממוצע 50 הימים'):
    (up?'אחרי העלייה המניה עדיין':'אחרי הירידה המניה עדיין')+' '+direction+(above?' ממוצע 50 הימים':' לממוצע 50 הימים')
  const why=crossing+' ('+price+'). המחזור היה '+vol+' מממוצע 20 הימים הקודמים.'
  const trigger=r.cross?'האם הסגירה הבאה תישאר '+direction+ (above?' הממוצע':' לממוצע')+' במחזור גבוה יותר?':
    (above===up?'האם הכיוון יישמר בסגירה נוספת במחזור מעל הממוצע?':'האם המחיר יחזור אל מעבר לממוצע בסגירות הבאות?')
  return {...r,why,trigger}
}
export function describe(result) {
  return {...result,top:result.top.map(narrative),source:'Alpaca SIP',basis:'raw',currency:'USD',
    scope:'watchlist',analysis:null}
}

export async function current(db,now=Date.now()) {
  const pair=sessions(now)
  const [history,samples]=await db.batch([
    db.prepare('SELECT symbol,bars FROM ta_history LIMIT 51'),
    db.prepare('SELECT day,phase,payload FROM ta_samples WHERE day BETWEEN ? AND ? ORDER BY day DESC').bind(DAYS[0],pair.day)
  ])
  if(!history.success||!samples.success)throw Error('snapshot_failed')
  const bySymbol=project(history.results,samples.results,now)
  return describe(scan(bySymbol,pair))
}
