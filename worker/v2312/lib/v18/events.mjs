// Single bounded watchlist pass, separate from in-depth issuer research.
// Priority measures screening interest, not direction or expected return.
import {recent8K} from '../research13/filings.mjs'
import {SYMBOLS} from '../alpaca/adapter.mjs'
const HOUR=3600000, iso=n=>new Date(n).toISOString()
const ids=Object.freeze({
  NVDA:1045810,AAPL:320193,MSFT:789019,AMZN:1018724,GOOGL:1652044,META:1326801,
  TSLA:1318605,AVGO:1730168,AMD:2488,INTC:50863,QCOM:804328,MU:723125,AMAT:6951,
  LRCX:707549,ADI:6281,TXN:97476,CSCO:858877,ORCL:1341439,CRM:1108524,IBM:51143,
  ADBE:796343,NFLX:1065280,COST:909832,WMT:104169,HD:354950,NKE:320187,
  MCD:63908,SBUX:829224,KO:21344,PEP:77476,PG:80424,JNJ:200406,PFE:78003,
  MRK:310158,ABBV:1551152,LLY:59478,UNH:731766,JPM:19617,BAC:70858,GS:886982,
  V:1403161,MA:1141391,XOM:2115436,CVX:93410,CAT:18230,GE:40545,BA:12927,
  DIS:1744489,CRH:849395,CTSH:1058290
})
export const names = {
  NVDA:'Nvidia',AAPL:'Apple',MSFT:'Microsoft',AMZN:'Amazon',GOOGL:'Alphabet|Google',META:'Meta Platforms|Meta',
  TSLA:'Tesla',AVGO:'Broadcom',AMD:'Advanced Micro Devices|AMD',INTC:'Intel',
  QCOM:'Qualcomm',MU:'Micron',AMAT:'Applied Materials',LRCX:'Lam Research',ADI:'Analog Devices',
  TXN:'Texas Instruments',CSCO:'Cisco',ORCL:'Oracle',CRM:'Salesforce',IBM:'IBM|International Business Machines',
  ADBE:'Adobe',NFLX:'Netflix',COST:'Costco',WMT:'Walmart',HD:'Home Depot',
  NKE:'Nike',MCD:'McDonald',SBUX:'Starbucks',KO:'Coca Cola',PEP:'PepsiCo|Pepsi',
  PG:'Procter and Gamble',JNJ:'Johnson and Johnson|J and J',PFE:'Pfizer',MRK:'Merck',ABBV:'AbbVie',
  LLY:'Eli Lilly',UNH:'UnitedHealth|United Health',JPM:'JPMorgan|JP Morgan',BAC:'Bank of America',GS:'Goldman Sachs',
  V:'Visa',MA:'Mastercard|Master Card',XOM:'Exxon Mobil|ExxonMobil|Exxon',CVX:'Chevron',CAT:'Caterpillar',
  GE:'GE Aerospace|General Electric',BA:'Boeing',DIS:'Disney',CRH:'CRH',CTSH:'Cognizant'
}
const symbolsByCik=new Map(Object.entries(ids).map(([s,n])=>[n,s]))
const themes=[
  [/\b(?:chips?|semiconductors?|gpus?)\b/i,['NVDA','AMD','INTC','AVGO','QCOM','MU','AMAT','LRCX','ADI','TXN']],
  [/\b(?:oil|crude|OPEC)\b/i,['XOM','CVX']],
  [/\b(?:banks?|banking)\b/i,['JPM','GS','BAC']],
  [/\b(?:drug prices?|pharmaceuticals?)\b/i,['JNJ','PFE','MRK','LLY','ABBV']]
]
const criteria=[
  ['guidance',96,/\b(raises?|cuts?|withdraws?|lowers?|boosts?|slashes?|revises?)\b.{0,50}\b(outlook|guidance|forecast)\b/i],
  ['regulation',92,/\b(export (restrictions?|curbs?|controls?|ban|limits?)|sanctions?|antitrust|tariffs?|FDA (rejects|approves)|regulatory ban|capital requirements?|price controls?)\b/i],
  ['transaction',90,/\b(acquires?|merger|takeover|agreement to (buy|sell)|bankruptcy|restatement|recall)\b/i],
  ['contract',86,/\b(awarded|wins?|lands?|secures?|signs?)\b.{0,60}\b(contracts?|orders?|deals?|agreements?)\b/i],
  ['earnings',82,/\b(earnings|revenue|EPS|quarterly results)\b/i],
  ['capital',64,/\b(dividend|repurchase|buyback|offering)\b/i],
  ['analyst',40,/\b(upgrades?|downgrades?|price target)\b/i],
]
const clean=s=>typeof s==='string'?s.replace(/<[^>]*>/g,' ').replace(/&amp;/gi,'&')
  .replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g,' ').replace(/\s+/g,' ').trim():''
const stamp=(s,now)=>{
  if(typeof s!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(s))return
  const n=Date.parse(s)
  if(n<=now&&n>=now-96*HOUR&&iso(Date.parse(s.slice(0,10))).startsWith(s.slice(0,10)))return iso(n)
}
function safeLink(s){
  if(typeof s!=='string'||s.length>1500)return
  try{
    const u=new URL(s)
    if(u.protocol!=='https:'||u.port||u.username||u.password||!/^([\w-]+\.)+[a-z]{2,}$/i.test(u.hostname))return
    u.hash=''
    for(const key of [...u.searchParams.keys()])if(/^utm_|^(ref|fbclid|gclid)$/i.test(key))u.searchParams.delete(key)
    return u.href
  }catch{}
}
const normalized=s=>s.toLowerCase().replace(/&/g,' and ').replace(/[^a-z0-9]+/g,' ').trim()
function mentioned(s,title){
  const words=' '+normalized(title)+' '
  if(s==='V'&&/\b(immigration|passport|travel|student|work|h 1b)\b/.test(words))return false
  return names[s].split('|').some(n=>words.includes(' '+normalized(n)+' '))||
    new RegExp('(?:\\$|NASDAQ: *|NYSE: *)'+s+'\\b').test(title)||
    (s.length>=3&&!['CAT','COST','CRM','ADI','DIS','AMAT'].includes(s)&&new RegExp('\\b'+s+'\\b').test(title))
}
function article(item,now){
  const title=clean(item?.headline),url=safeLink(item?.url),publishedAt=stamp(item?.created_at,now)
  if(!url||!publishedAt||title.length<8||title.length>400||!Array.isArray(item.symbols))return []
  if(item.updated_at!=null&&!(stamp(item.updated_at,now)>=publishedAt))return []
  const direct=SYMBOLS.filter(s=>item.symbols.includes(s)&&mentioned(s,title))
  if(!direct.length)return []
  const [category,base]=criteria.find(([, ,re])=>re.test(title))??['other',25]
  const speculative=/\b(could|may|might|rumors?|expected|preview|would|to watch|what if|why|will|potential)\b|\?/i.test(title)
  const rows=direct.map(symbol=>({title,url,publishedAt,source:'Alpaca',publisher:clean(item.source).slice(0,64),
    category,symbol,origin:symbol,related:false,score:speculative?Math.min(45,base):base}))
  if(category==='regulation'&&!speculative)for(const [re,peers] of themes){
    const origin=direct.find(s=>peers.includes(s))
    if(!origin||!re.test(title))continue
    for(const symbol of peers)if(!direct.includes(symbol))rows.push({...rows[0],symbol,origin,related:true,score:55})
  }
  return rows
}
// Latest SEC current-filings Atom feed. An 8-K notification alone does not
// establish the event's details. Only recognized issuer CIKs can enter the scan.
const secScore=items=>items.some(i=>['1.01','1.02','1.03','2.01','2.02','2.05','2.06','4.02','5.01','5.02'].includes(i))?96:74
function filings(raw,now){
  if(!/<feed\b/i.test(raw)||!/<\/feed>/i.test(raw)||/<!DOCTYPE|<!ENTITY/i.test(raw))throw Error('invalid')
  const entries=[...raw.matchAll(/<entry\b[^>]*>([\s\S]*?)<\/entry>/gi)]
  const rows=[]
  for(const [,xml] of entries.slice(0,100)){
    const label=clean(xml.match(/<title\b[^>]*>([^<]*)<\/title>/i)?.[1])
    if(!/^8-K(?:\/A)?\s+-/i.test(label))continue
    const cik=Number(label.match(/\((\d{1,10})\)\s*\(Filer\)/i)?.[1])
    const symbol=symbolsByCik.get(cik)
    const publishedAt=stamp(xml.match(/<updated>([^<]+)<\/updated>/i)?.[1]?.trim(),now)
    const accession=xml.match(/\b(\d{10}-\d{2}-\d{6})\b/)?.[1]
    if(!symbol||!publishedAt||!accession)continue
    const items=[...new Set([...xml.matchAll(/\bItem\s+(\d\.\d\d)\b/gi)].map(m=>m[1]))].slice(0,8)
    const url='https://www.sec.gov/Archives/edgar/data/'+cik+'/'+accession.replaceAll('-','')+'/'+accession+'-index.htm'
    const title=symbol+' SEC '+label.split(' ')[0]+(items.length?' · '+items.join(', '):'')+' · '+accession
    rows.push({symbol,origin:symbol,related:false,title,url,publishedAt,source:'SEC',category:'8-K',items,score:secScore(items)})
  }
  return {rows,capped:entries.length>=100}
}
async function read(url,headers,fetchImpl,maxBytes=1500000){
  const ctrl=new AbortController(),timer=setTimeout(()=>ctrl.abort(),6000)
  try{
    const r=await fetchImpl(url,{redirect:'error',headers,signal:ctrl.signal})
    if(r.status!==200){
      await r.body?.cancel().catch(()=>{})
      throw Error(({401:'denied',403:'denied',429:'throttled'})[r.status]||'unavailable')
    }
    const reader=r.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true})
    let text='',size=0
    try{
      while(true){
        const {value,done}=await reader.read()
        if(done)break
        size+=value.byteLength
        if(size>maxBytes)throw Error('invalid')
        text+=decoder.decode(value,{stream:true})
      }
      return text+decoder.decode()
    }finally{await reader.cancel().catch(()=>{})}
  }catch(e){if(ctrl.signal.aborted)throw Error('timeout');throw e}
  finally{clearTimeout(timer)}
}
const failure=e=>['missing_credentials','denied','throttled','invalid','timeout','identity_mismatch'].includes(e?.message)
  ?e.message:e instanceof SyntaxError?'invalid':'unavailable'
const ua=env=>env.SEC_USER_AGENT||'TradingAgentsDev/23.19 (MaorBuskila research https://github.com/MaorBuskila/TradingAgents/issues)'

async function newsPageScan(id,symbols,pages,keys,now,fetchImpl){
  const rows=[]
  let status='ok',capped=false
  try{
    if(!keys.every(k=>typeof k==='string'&&/^[!-~]{1,512}$/.test(k)))throw Error('missing_credentials')
    const params=new URLSearchParams({symbols:symbols.join(','),limit:'50',sort:'desc',include_content:'false',
      start:iso(now-96*HOUR),end:iso(now-16*60000)})
    const headers={'APCA-API-KEY-ID':keys[0],'APCA-API-SECRET-KEY':keys[1]}
    for(let page=0;page<pages;page++){
      const raw=await read('https://data.alpaca.markets/v1beta1/news?'+params,headers,fetchImpl)
      const data=JSON.parse(raw)
      if(!Array.isArray(data?.news))throw Error('invalid')
      for(const item of data.news.slice(0,50))rows.push(...article(item,now).filter(x=>symbols.includes(x.origin)))
      const token=data.next_page_token
      capped=!!token
      if(!token)break
      if(typeof token!=='string'||token.length>1200||token===params.get('page_token'))throw Error('invalid')
      params.set('page_token',token)
    }
  }catch(e){
    status=failure(e)
    capped ||= rows.length>0
  }
  return {id,status,capped,rows}
}
async function atom(env,now,fetchImpl){
  const id='sec'
  try{
    const url='https://www.sec.gov/cgi-bin/browse-edgar?action=getcurrent&type=8-K&owner=exclude&count=100&output=atom'
    return {id,status:'ok',...filings(await read(url,{'User-Agent':ua(env),Accept:'application/atom+xml'},fetchImpl),now)}
  }catch(e){return {id,status:failure(e),rows:[],capped:false}}
}

// Reuse the issuer parser, with the narrower 96h screen cutoff. Check the
// first three issuers in technical order without Atom notices. Pace requests
// and stop the batch on a rate limit, authorization failure or timeout.
async function notices(symbols,env,now,fetchImpl){
  const checks=[],rows=[]
  for(const symbol of symbols.slice(0,3)){
    await new Promise(resolve=>setTimeout(resolve,160))
    try{
      const cik=String(ids[symbol]).padStart(10,'0')
      const raw=JSON.parse(await read('https://data.sec.gov/submissions/CIK'+cik+'.json',
        {'User-Agent':ua(env),Accept:'application/json'},fetchImpl,7*1024*1024))
      if(String(raw?.cik).padStart(10,'0')!==cik||!Array.isArray(raw?.tickers)||!raw.tickers.includes(symbol))
        throw Error('identity_mismatch')
      const r=raw.filings?.recent
      if(!Array.isArray(r?.form)||r.form.length>40000||
        ['acceptanceDateTime','filingDate','accessionNumber'].some(k=>!Array.isArray(r[k])||r[k].length!==r.form.length))
        throw Error('invalid')
      const found=recent8K(raw,symbol,iso(now)).filter(x=>stamp(x.publishedAt,now))
      for(const notice of found)rows.push({...notice,origin:symbol,related:false,score:secScore(notice.items)})
      checks.push({symbol,status:'ok',count:found.length})
    }catch(e){
      const status=failure(e)
      checks.push({symbol,status})
      if(['throttled','denied','timeout','unavailable'].includes(status))break
    }
  }
  const success=checks.filter(c=>c.status==='ok').length
  return {id:'sec-submissions',status:success===checks.length?'ok':success?'partial':checks.at(-1).status,
    capped:success<symbols.length,checks,rows}
}

export async function events(env={},now=Date.now(),fetchImpl=fetch,screen=[]){
  const keys=[env.APCA_API_KEY_ID,env.APCA_API_SECRET_KEY]
  const [news,sec]=await Promise.all([newsPageScan('alpaca',SYMBOLS,3,keys,now,fetchImpl),atom(env,now,fetchImpl)])
  const sources=[news,sec]
  const symbols=[...new Set(screen.map(r=>r.symbol).filter(s=>SYMBOLS.includes(s)))]
  const gaps=symbols.filter(s=>!news.rows.some(x=>!x.related&&x.symbol===s))
  const unchecked=symbols.filter(s=>!sec.rows.some(x=>x.symbol===s))
  const extra=[]
  if(gaps.length&&news.status==='ok'&&news.capped)
    extra.push(newsPageScan('alpaca-gap',gaps,1,keys,now,fetchImpl))
  if(unchecked.length&&sec.status!=='throttled')
    extra.push(notices(unchecked,env,now,fetchImpl))
  sources.push(...await Promise.all(extra))
  for(const source of sources)source.rows=source.rows.filter(r=>!keys.some(k=>k&&JSON.stringify(r).includes(k)))
  const bySymbol=Object.fromEntries(SYMBOLS.map(s=>[s,[]]))
  const rows=sources.flatMap(s=>s.rows)
  for(const row of rows)row.score=Math.max(1,row.score-Math.floor((now-Date.parse(row.publishedAt))/(12*HOUR))*6)
  rows.sort((a,b)=>b.score-a.score||b.publishedAt.localeCompare(a.publishedAt)||a.url.localeCompare(b.url))
  for(const row of rows){
    const list=bySymbol[row.symbol]
    if(list.length<3&&!list.some(prev=>prev.url===row.url||normalized(prev.title)===normalized(row.title)))list.push(row)
  }
  return {bySymbol,asOf:iso(now),sources:sources.map(({rows,...meta})=>({...meta,count:new Set(rows.filter(r=>!r.related).map(r=>r.url)).size}))}
}
