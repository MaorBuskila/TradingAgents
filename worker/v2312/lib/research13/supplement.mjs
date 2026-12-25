import {extra} from './extra.mjs'
import {SYMBOLS} from '../alpaca/adapter.mjs'
import {tone} from './tone.mjs'
const current=()=>new Date().toISOString()

// The approved manifest contains only derived statement facts, checksums
// and SEC links. Revalidation of a new panel requires a new reviewed digest.
export const expected='f35f05515cd74be7f61bb0cacbb72a2eca56e6fa25b24f2b6cfe48b4126846b6'
export async function baseline(env,bytes){
  const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join('')
  if(digest!==expected)throw Error('manifest_mismatch')
  const data=JSON.parse(new TextDecoder().decode(bytes)),captured=current()
  if(Object.keys(data).length!==50)throw Error('manifest_size')
  for(const s of SYMBOLS){
    const r=data[s],f=r?.filing
    if(r?.symbol!==s||!f?.url?.startsWith('https://www.sec.gov/Archives/edgar/data/')||
      !(Date.parse(f.accepted)<=Date.parse(r.asOf)&&Date.parse(r.asOf)<=Date.parse(captured))||
      !r.facts?.assets||!(r.facts.netIncome||r.facts.consolidatedProfit)||!r.facts.operatingCashFlow||
      Object.values(r.facts).some(v=>v.accession!==f.accession||v.periodEnd!==f.periodEnd||!Number.isFinite(v.value)))
      throw Error('invalid_fact')
  }
  const json=JSON.stringify(data)
  await env.DB.prepare('INSERT INTO ta_research13(slot,symbol,asOf,captured,payload) VALUES(?,?,?,?,?) ON CONFLICT(slot) DO NOTHING')
    .bind(expected,'@sec',captured,captured,json).run()
  const saved=await env.DB.prepare('SELECT payload FROM ta_research13 WHERE slot=?').bind(expected).first()
  if(saved?.payload!==json)throw Error('readback')
  return {verified:50,digest}
}
export async function community(env){
  const t=current(),slot='community/'+Math.floor(Date.now()/3600000)
  const claimed=await env.DB.prepare('INSERT INTO ta_research13(slot,symbol,asOf) VALUES(?,?,?) ON CONFLICT(slot) DO NOTHING RETURNING slot')
    .bind(slot,'@community',t).first()
  if(!claimed)return {status:'cached_or_in_progress'}
  const v=await extra(t)
  // Retain a previous usable provider snapshot after a transient failure.
  // Keep its own observation date and the new failure visible to callers.
  const prior=await env.DB.prepare("SELECT payload FROM ta_research13 WHERE symbol='@community' AND captured IS NOT NULL ORDER BY captured DESC LIMIT 1").first()
  if(prior){
    const prev=JSON.parse(prior.payload)
    for(const id of ['tradestie','apewisdom']){
      const old=prev[id]
      if(!v[id].count&&v[id].issues?.length&&old?.count&&Date.parse(t)-Date.parse(old.observedAt)<86400000){
        v[id]={...old,refreshIssue:v[id].status}
      }
    }
  }
  await env.DB.prepare('UPDATE ta_research13 SET captured=?,payload=? WHERE slot=? AND captured IS NULL')
    .bind(current(),JSON.stringify(v),slot).run()
  const stored=await env.DB.prepare('SELECT payload FROM ta_research13 WHERE slot=?').bind(slot).first()
  if(stored?.payload!==JSON.stringify(v))throw Error('readback')
  return {status:'stored',providers:[v.tradestie,v.apewisdom].map(({id,status,count})=>({id,status,count}))}
}
export async function extras(env){
  const {results}=await env.DB.prepare("SELECT symbol,captured,payload FROM ta_research13 WHERE (slot=? OR symbol='@community') AND captured IS NOT NULL ORDER BY captured DESC LIMIT 4").bind(expected).all()
  let sec=results.find(x=>x.symbol==='@sec'),panel=results.find(x=>x.symbol==='@community')
  if(!sec)sec=await env.DB.prepare('SELECT captured,payload FROM ta_research13 WHERE slot=?').bind(expected).first()
  const mediaRow=await env.DB.prepare('SELECT captured,payload FROM ta_research13 WHERE slot=?').bind(mediaDigest).first()
  return {media:mediaRow?JSON.parse(mediaRow.payload):{},mediaAt:mediaRow?.captured,asOf:sec?.captured,sec:sec?JSON.parse(sec.payload):{},panel:panel?JSON.parse(panel.payload):null}
}
export function enrich(record,added){
  if(!record)return null
  const {symbol,filings}=record
  const archived=added.sec[symbol],live=filings?.filing
  const allow=archived&&filings?.status!=='ready'&&(!live||live.accession===archived.filing.accession)&&
    (!filings?.cik||archived.cik===filings.cik)&&!filings?.issues?.some(x=>x.includes('identity_mismatch'))
  const community={}
  if(added.panel)for(const id of ['tradestie','apewisdom']){
    const {bySymbol,...meta}=added.panel[id]
    community[id]={...meta,item:bySymbol[symbol]||null}
  }
  const support=added.media?.[symbol]
  const news=support?.asOf===record.asOf&&record.news.status!=='ready'?{...support,mergedAt:added.mediaAt}:record.news
  return {...record,news,filings:allow?{...archived,recent8K:filings?.recent8K??[],reviewedAt:added.asOf}:filings,
    directSEC:{status:filings.status,issues:filings.issues,sources:filings.sources},
    community,tone:tone(news),evidenceAsOf:[record.captured,news.mergedAt,added.asOf,added.panel?.observedAt].filter(Boolean).sort().at(-1)}
}

// Pause affected routes after three refusals. Do not keep requesting refused
// endpoints for each remaining ticker, or attribute a skipped call to a feed.
export async function circuits(env,start){
  const {results}=await env.DB.prepare(`SELECT json_extract(payload,'$.news.sources') AS news,
    json_extract(payload,'$.social.sources') AS social,json_extract(payload,'$.filings.sources') AS filings
    FROM ta_research13 WHERE symbol NOT LIKE '@%' AND captured>? ORDER BY captured DESC LIMIT 120`)
    .bind(new Date(start-86400000).toISOString()).all()
  const blocked={},groups=new Map()
  for(const row of results)for(const x of Object.values(row).flatMap(a=>JSON.parse(a||'[]'))){
    if(x.status.startsWith('skipped'))continue
    if(!groups.has(x.id))groups.set(x.id,[])
    groups.get(x.id).push(x.status)
  }
  for(const [id,states] of groups)if(states.length>=3&&states.slice(0,3).every(v=>['denied','throttled','http_403','http_429'].includes(v)))blocked[id]='skipped_'+states[0]
  return blocked
}
const ids={'public.api.bsky.app':'bluesky','feeds.finance.yahoo.com':'yahoo','news.google.com':'google',
  'data.sec.gov':'SEC-submissions','data.alpaca.markets':'alpaca','mastodon.social':'mastodon','hn.algolia.com':'hackernews'}
export function approvedReader(blocked,fn=fetch){
  return async(url,init)=>{
    const parsed=new URL(url)
    if(parsed.protocol!=='https:'||parsed.username||parsed.password||parsed.port)throw Error('invalid_origin')
    const id=ids[parsed.hostname]
    if(!id||blocked[id])throw Error('paused')
    return fn(url,init)
  }
}

// Reviewed snapshot of in-window headlines previously collected in the project.
// The supplement is bound to the exact original observation of each ticker.
export const mediaDigest='5fabfc31ed1bac53c5f4c4fdeb2ea275efdd7b60694382fa97c889c89eef1654'
export async function cachedNews(env,bytes){
  const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join('')
  if(digest!==mediaDigest)throw Error('unexpected_archive')
  const m=JSON.parse(new TextDecoder().decode(bytes)),captured=current()
  for(const [s,row] of Object.entries(m)){
    if(!SYMBOLS.includes(s)||row.symbol!==s||row.liveStatus==='ready'||row.status!=='ready'||
      !row.items.length||!row.archiveRetrieved?.length||!(Date.parse(row.asOf)<=Date.parse(captured))||
      !row.archiveRetrieved.every(x=>Date.parse(x)<=Date.parse(row.asOf))||
      !row.items.every(i=>i.url.startsWith('https://')&&Date.parse(i.publishedAt)<=Date.parse(row.asOf)&&
        Date.parse(i.publishedAt)>=Date.parse(row.asOf)-604800000))throw Error('invalid_story')
  }
  const raw=JSON.stringify(m)
  await env.DB.prepare('INSERT INTO ta_research13(slot,symbol,asOf,captured,payload) VALUES(?,?,?,?,?) ON CONFLICT(slot) DO NOTHING')
    .bind(mediaDigest,'@news',captured,captured,raw).run()
  const row=await env.DB.prepare('SELECT payload FROM ta_research13 WHERE slot=?').bind(mediaDigest).first()
  if(row?.payload!==raw)throw Error('news_readback')
  return {verified:Object.keys(m).length,digest}
}
