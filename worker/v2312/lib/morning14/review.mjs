import {ROLES,roleAudit} from '../alpaca/agents.mjs'
import {SYMBOLS} from '../alpaca/adapter.mjs'
import {current} from './brief.mjs'

// Host-supplied, content-addressed release. Raw research is never in source.
// The owner-private service can register only this exact audited run.
export const approved='47b9d382f8d5c79f922989d27b9e4df4042a91806e62596aca02825b1b4b52b8'
export const names=['ניתוח טכני','סנטימנט · חסר אימות','חדשות','דוחות כספיים','תרחיש חיובי','תרחיש שלילי','מנהל המחקר','סוחר','סיכון גבוה','סיכון נמוך','סיכון מאוזן','מנהל התיק']
const fields={recommendation:'דירוג בסימולציה',rationale:'נימוק',strategic_actions:'תנאי הסימולציה',action:'תרחיש',reasoning:'נימוק',rating:'דירוג בסימולציה',executive_summary:'מסקנה',investment_thesis:'תזה',time_horizon:'אופק',price_target:'יעד'}
export function present(value){
  if(typeof value!=='string')return Object.entries(value).map(([k,v])=>(fields[k]??k)+' · '+v).join('\n\n')
  return value.split('\n').filter(s=>!s.startsWith('|---')).map(s=>s.startsWith('|')?s.slice(1,-1).split('|').map(k=>k.trim()).join(' · '):s).join('\n')
}
function verify(b,record){
  const {bundle,roles,summary,counter,trigger,note}=record
  const r=b.top[0], audit=roleAudit(bundle,roles)
  if(!r||b.covered!==50||b.selected!==bundle.symbol||r.symbol!==bundle.symbol||b.day!==bundle.day||
    r.close!==bundle.latest.close||Math.abs(r.ma50-bundle.indicators.close_50_sma)>1e-7||
    audit.supplied!==12||audit.decision!=='Wait'||bundle.trading_approved!==false||
    audit.reviewed.some(t=>t.reasons.length && !(t.id==='social'&&t.reasons.join()==='no_supported_citation')))
    throw Error('scope_mismatch')
  const headlines=bundle.evidence.find(v=>v.ref==='E11').data.items
  const filing=bundle.evidence.find(v=>v.ref==='E13').data.filing
  const order=headlines.find(v=>v.url.startsWith('https://www.prnewswire.com/'))
  return {observedAt:bundle.research.asOf,symbol:b.selected,summary,counter,trigger,note,
    supported:audit.supported,links:[{label:'דוח 10-Q · '+filing.filed,url:filing.url},
      {label:'הודעת החברה · '+order.publishedAt.slice(0,10),url:order.url}],
    reports:ROLES.map((id,i)=>({id,label:names[i],body:present(roles[id])}))}
}

export async function saveReviewed(db,bytes,now=Date.now()){
  const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),n=>n.toString(16).padStart(2,'0')).join('')
  if(digest!==approved)throw Error('unreviewed_input')
  const record=JSON.parse(new TextDecoder().decode(bytes))
  const instant=Date.parse(record.bundle.research.asOf)
  if(!(instant<=now))throw Error('future_snapshot')
  const b=await current(db,instant)
  const analysis=verify(b,record), encoded=JSON.stringify({...b,analysis})
  await db.prepare('INSERT INTO ta_morning14(day,digest,snapshot) VALUES(?,?,?) ON CONFLICT(day) DO NOTHING').bind(b.day,digest,encoded).run()
  const saved=await load(db,b.day)
  if(JSON.stringify(saved)!==encoded)throw Error('snapshot_conflict')
  return {day:b.day,covered:b.covered,selected:b.selected,supplied:analysis.reports.length,supported:analysis.supported,digest,gate:b.gate}
}
async function load(db,day){
  const row=await db.prepare('SELECT snapshot FROM ta_morning14 WHERE day=? AND digest IN (?,\'daily17\')').bind(day,approved).first()
  if(!row)return null
  const saved=JSON.parse(row.snapshot)
  delete saved.provenance
  return saved
}
export async function brief(db,day,now=Date.now()){
  if(day){
    const saved=await load(db,day)
    return saved?{...saved,archived:true}:null
  }
  const b=await current(db,now)
  const cached=await load(db,b.day)
  const matching=cached&&cached.previous===b.previous&&JSON.stringify(cached.rows)===JSON.stringify(b.rows)&&
    (!cached.analysis||Date.parse(cached.analysis.observedAt)<=now)&&(!cached.context||Date.parse(cached.context.asOf)<=now)
  const prior=await db.prepare("SELECT day FROM ta_morning14 WHERE day<? AND digest IN (?, 'daily17') ORDER BY day DESC LIMIT 1").bind(b.day,approved).first()
  return {...(matching?cached:b),archiveDay:prior?.day??null}
}

// Stock-specific lookup is independent of today's scan result. Only approved,
// dated research can be returned, and never the report of another symbol.
export async function stockReview(db,symbol,now=Date.now()){
  if(!SYMBOLS.includes(symbol))throw Error('invalid_symbol')
  const row=await db.prepare(
    "SELECT day,snapshot FROM ta_morning14 WHERE digest IN (?, 'daily17') AND json_extract(snapshot,'$.analysis.symbol')=? ORDER BY day DESC LIMIT 1"
  ).bind(approved,symbol).first()
  if(!row)return null
  const b=JSON.parse(row.snapshot), a=b.analysis
  const ids=a?.reports?.map(r=>r.id)
  if(b.day!==row.day||b.selected!==symbol||a?.symbol!==symbol||b.gate!=='Wait'||
      b.trading_approved!==false||!Array.isArray(ids)||ids.length!==ROLES.length||
      !ROLES.every((id,i)=>ids[i]===id)||!(Date.parse(a.observedAt)<=now))throw Error('invalid_review')
  return {symbol,day:b.day,gate:b.gate,trading_approved:false,analysis:a}
}
