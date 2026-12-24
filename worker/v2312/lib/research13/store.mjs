// Owner-private, on-demand research. No writes to any price or experiment table.
import { SYMBOLS } from '../alpaca/adapter.mjs'
import { news } from './news.mjs'
import { social } from './social.mjs'
import { filings } from './filings.mjs'

import {extras,enrich,approvedReader,circuits} from './supplement.mjs'
export async function profile(env,symbol){
  const [report,added]=await Promise.all([latest(env,symbol),extras(env)])
  return enrich(report,added)
}
const sources = {news, social, filings}
const valid=s=>SYMBOLS.includes(s)
const iso = n=>new Date(n).toISOString()
const hour=3600000
const ny=new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',hourCycle:'h23',hour:'2-digit',minute:'2-digit'})
export function reserved(now){
  const [h,m]=ny.format(now).split(':').map(Number)
  return [9,13,16,20].includes(h)&&m>=30&&m<=55
}
export async function latest(env,symbol){
  if(!valid(symbol))throw Error('invalid_symbol')
  const row=await env.DB.prepare('SELECT payload FROM ta_research13 WHERE symbol=? AND captured IS NOT NULL ORDER BY asOf DESC LIMIT 1').bind(symbol).first()
  if(!row)return null
  const value=JSON.parse(row.payload)
  if(value.symbol!==symbol||!Number.isFinite(Date.parse(value.asOf)))throw Error('wrong_record')
  return value
}
export async function coverage(env){
  const {results}=await env.DB.prepare(`SELECT symbol, asOf, captured,
    json_extract(payload,'$.news.status') AS news,json_extract(payload,'$.social.status') AS social,
    json_extract(payload,'$.filings.status') AS filings,
    json_extract(payload,'$.filings.filing.accession') AS accession,
    json_extract(payload,'$.filings.cik') AS cik,json_extract(payload,'$.filings.issues') AS issues FROM ta_research13
    WHERE captured IS NOT NULL AND symbol NOT LIKE '@%' ORDER BY asOf DESC`).all()
  const items=SYMBOLS.map(symbol=>results.find(r=>r.symbol===symbol)||{symbol})
  const added=await extras(env)
  for (const row of items){
    const a=added.sec[row.symbol]
    if(row.captured&&a&&row.filings!=='ready'&&(!row.cik||a.cik===row.cik)&&(!row.accession||row.accession===a.filing.accession)&&!row.issues?.includes('identity_mismatch'))row.filings=a.status
    row.liveNews=row.news
    if(row.captured&&added.media[row.symbol]?.asOf===row.asOf&&row.news!=='ready')row.news=added.media[row.symbol].status
    delete row.cik
    delete row.issues
    delete row.accession
  }
  const ready=Object.fromEntries(Object.keys(sources).map(k=>[k,items.filter(row=>row[k]==='ready').length]))
  return {items,ready,checked:items.filter(x=>x.captured).length,total:items.length,trading_approved:false}
}
export async function sample(env,symbol,{clock=Date.now,readers=sources}={}){
  if(!valid(symbol))throw Error('invalid_symbol')
  const start=clock(),asOf=iso(start)
  if(reserved(start))return {symbol,status:'price_window'}
  const existing=await latest(env,symbol)
  if(existing && start-Date.parse(existing.asOf)<15*60000)return {status:'cached',symbol,asOf:existing.asOf}
  const slot='r13/'+symbol+'/'+Math.floor(start/(15*60000))
  const claim=await env.DB.prepare('INSERT INTO ta_research13(slot,symbol,asOf) VALUES(?,?,?) ON CONFLICT(slot) DO NOTHING RETURNING slot')
    .bind(slot,symbol,asOf).first()
  if(!claim)return {status:'in_progress',symbol}
  const settings={
    news:{APCA_API_KEY_ID:env.APCA_API_KEY_ID,APCA_API_SECRET_KEY:env.APCA_API_SECRET_KEY},
    social:{},filings:{SEC_USER_AGENT:env.SEC_USER_AGENT||'TradingAgentsDev/23.13 (MaorBuskila research, +https://github.com/MaorBuskila/TradingAgents/issues)'}
  }
  const paused=await circuits(env,start)
  const transport=approvedReader(paused)
  const tasks=Object.keys(sources).map(async id=>{
    try{
      const v=await readers[id](symbol,asOf,settings[id],transport)
      for(const src of v.sources||[])if(paused[src.id])src.status=paused[src.id]
      if(id==='filings'&&paused['SEC-submissions'])v.issues=['SEC-submissions:'+paused['SEC-submissions']]
      if(v?.symbol!==symbol||v?.asOf!==asOf||!Array.isArray(v.sources)||!['ready','partial','missing'].includes(v.status))
        throw Error('invalid_result')
      const serialized=JSON.stringify(v)
      if(serialized.length>65000||Object.values(settings.news).some(x=>x&&serialized.includes(x)))throw Error('unsafe_response')
      return [id,v]
    } catch {return [id,{symbol,asOf,status:'missing',sources:[],issue:'adapter_error'}]}
  })
  const entries=Object.fromEntries(await Promise.all(tasks))
  const captured=iso(clock())
  const record={symbol,asOf,captured,...entries,trading_approved:false,backtest_eligible:false}
  const raw=JSON.stringify(record)
  const saved=await env.DB.prepare('UPDATE ta_research13 SET captured=?,payload=? WHERE slot=? AND captured IS NULL RETURNING symbol')
    .bind(captured,raw,slot).first()
  if(saved?.symbol!==symbol||JSON.stringify(await latest(env,symbol))!==raw)throw Error('readback_mismatch')
  return {status:'stored',symbol,asOf,captured}
}
export function evidenceFor(record,now=Date.now()){
  const result=[]
  if(!record||!(Date.parse(record.captured)<=now)||!(Date.parse(record.asOf)<=Date.parse(record.captured)))return result
  const policy=[['news','news','E11','get_news',6],['social','social','E12','get_stock_sentiment',6],['filings','fundamentals','E13','get_fundamentals',24]]
  for(const [source,role,ref,tool,age] of policy){
    const v=record[source]
    if(v?.symbol!==record.symbol||v?.status!=='ready'||!(Date.parse(v.asOf)<=now))continue
    if(v.reviewedAt&&source==='filings'){
      if(!(Date.parse(v.reviewedAt)<=now)||now-Date.parse(v.asOf)>7*24*hour)continue
    } else if(v.asOf!==record.asOf||now-Date.parse(v.asOf)>age*hour)continue
    if(source==='filings'&&(!(v.facts?.netIncome||v.facts?.consolidatedProfit)||!v.facts?.assets||
      !v.facts?.operatingCashFlow||!(Date.parse(v.filing?.accepted)<=Date.parse(v.asOf))))continue
    if(v.mergedAt&&!(Date.parse(v.mergedAt)<=now))continue
    if(role==='news'&&!(v.channels7d>=2&&v.families48h>=2&&v.items?.length>=2))continue
    if(role==='social'&&!(v.sources?.filter(x=>x.status==='ok'&&x.authors>=5).length>=2&&Number.isFinite(v.score)))continue
    result.push({ref,tool,role,symbol:record.symbol,asOf:v.asOf,captured:v.reviewedAt||v.mergedAt||record.captured,data:v})
  }
  return result
}
