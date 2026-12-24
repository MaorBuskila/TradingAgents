// Metadata-only, fixed-origin news sampler. No feeds are followed or article
// bodies fetched. The sampling window is independent of the market-bar clock.
const names = {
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
const HOUR=3600000, MAX_BYTES=1024*1024
const string=value=>typeof value==='string'?value:''
const normalize=s=>s.normalize('NFKD').toLowerCase().replace(/['’]/g,'')
  .replace(/&/g,' and ').replace(/[^a-z0-9]+/g,' ').trim()
const issuerWords=new Map(Object.entries(names).map(([k,v])=>[k,v.split('|').map(normalize)]))
function matches(symbol,title) {
  const t=' '+normalize(title)+' '
  if(new RegExp('(?:^|[^A-Za-z0-9])(?:\\$|NYSE:\\s*|NASDAQ:\\s*)'+symbol+'\\b').test(title))return true
  if(symbol.length>=3 && !['CAT','COST','CRM','ADI','META','DIS','CRH','AMAT'].includes(symbol) &&
     new RegExp('\\b'+symbol+'\\b').test(title))return true
  if(!issuerWords.get(symbol).some(alias=>t.includes(' '+alias+' ')||t.includes(' '+alias+'s ')))return false
  if(symbol==='V' || symbol==='CRH') {
    if(symbol==='V' && /\b(h 1b|h1b|immigration|travel visa|visa waiver|visa applicants|entry visa|student visa|work visa|passport)\b/.test(t))return false
    return /\b(stock|shares?|price target|earnings|payment[s]?|cards?|mastercard|credit|debit|fintech|nyse|inc|plc|concrete|cement|materials|holdings?|dividends?|investors?|analysts?|quarterly|buyback|etf)\b/.test(t)
  }
  return true
}
const groups=[
  [/\b(benzinga)\b/,'benzinga'],[/\b(reuters|thomson reuters)\b/,'reuters'],
  [/\b(marketwatch|barron[s]?|dow jones|wall street journal|wsj)\b/,'dow jones'],
  [/\b(motley fool|fool com)\b/,'motley fool'],[/\b(bloomberg)\b/,'bloomberg'],
  [/\b(yahoo)\b/,'unknown'],[/\b(cnbc|nbc news)\b/,'nbc'],
  [/\b(associated press|ap news)\b/,'associated press'],
  [/\b(investors business daily|investors com)\b/,'dow jones'],
  [/\b(pr newswire|business wire|globenewswire|accesswire|access newswire)\b/,'wire releases']
]
function family(name) {
  const n=normalize(name).replace(/^(www |the )| (com|org|net|co uk|us)$/g,'')
  if(!n||['google','google news','unknown','finance','google finance','rss'].includes(n))return 'unknown'
  return groups.find(([pattern])=>pattern.test(n))?.[1]??n
}
const entities={amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:' '}
const clean=s=>string(s).replace(/<!\[CDATA\[([\s\S]*?)\]\]>/gi,'$1')
  .replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi,(_,key)=>{
    if(key[0]!=='#') return entities[key.toLowerCase()]??' '
    const n=Number(key.slice(1).replace(/^x/i,'0x'))
    return n>0&&n<=0x10ffff?String.fromCodePoint(n):' '
  }).replace(/<[^>]*>/g,' ').replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g,' ').replace(/\s+/g,' ').trim()
function field(xml,key) {
  return clean(new RegExp('<'+key+'(?:\\s[^>]*)?>([\\s\\S]*?)</'+key+'>','i').exec(xml)?.[1])
}
function rss(xml,id) {
  if(!/<rss\b/i.test(xml)||!/<\/rss>/i.test(xml)||/<!DOCTYPE|<!ENTITY/i.test(xml))throw Error()
  const rows=[]
  for(const m of xml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)) {
    if(rows.length===120)break
    // Ignore description, media, and any untrusted HTML embedded in them.
    const item=m[1].replace(/<(description|content:encoded)\b[^>]*>[\s\S]*?<\/\1>/gi,'')
    let title=field(item,'title'), publisher=field(item,'source')
    if(id==='google'&&publisher&&title.endsWith(' - '+publisher))title=title.slice(0,-publisher.length-3)
    rows.push({title,publisher,url:field(item,'link'),date:field(item,'pubDate')})
  }
  return rows
}
function alpaca(raw,symbol) {
  const data=JSON.parse(raw)
  if(!Array.isArray(data?.news))throw Error()
  return data.news.slice(0,50).filter(x=>Array.isArray(x?.symbols)&&x.symbols.includes(symbol))
    .map(x=>({title:clean(x.headline),publisher:clean(x.source),url:string(x.url),date:x.created_at,updated:x.updated_at}))
}
function stamp(date) {
  if(!/(?:Z|GMT|UTC|[+-]\d\d:?\d\d)$/i.test(string(date)))return NaN
  return Date.parse(date)
}
function parse(row,id,symbol,end) {
  const {title,url,date,updated}=row
  const ms=stamp(date)
  if(!Number.isFinite(ms)||ms>end||ms<end-168*HOUR||title.length<6||title.length>450||
     url.length>2048||!matches(symbol,title))return null
  if(updated!=null&&!(stamp(updated)>=ms&&stamp(updated)<=end))return null
  let link
  try {link=new URL(url)}catch{return null}
  if(link.protocol!=='https:'||link.username||link.password||link.port||!/^([a-z\d-]+\.)+[a-z]{2,}$/i.test(link.hostname))return null
  link.hash=''
  for(const name of [...link.searchParams.keys()])if(/^(utm_|guccounter|oc$|ref$|ncid$)/i.test(name))link.searchParams.delete(name)
  const publisher=row.publisher.slice(0,90)||(id==='yahoo'?'Yahoo Finance':'Unknown')
  return {source:id,publisher,family:family(publisher),url:link.href,publishedAt:new Date(ms).toISOString(),title}
}
async function read(response) {
  if(!response.body||Number(response.headers.get('content-length'))>MAX_BYTES)throw Error()
  const reader=response.body.getReader(), decoder=new TextDecoder('utf-8',{fatal:true})
  let bytes=0, raw=''
  try{
    for(;;){
      const {done,value}=await reader.read()
      if(done)return raw+decoder.decode()
      bytes+=value.byteLength
      if(bytes>MAX_BYTES)throw Error()
      raw+=decoder.decode(value,{stream:true})
    }
  } finally {await reader.cancel().catch(()=>{})}
}
async function load(id,url,symbol,end,fetchImpl,keys) {
  const fail=status=>({id,status,items:[]})
  const headers={Accept:'application/rss+xml, application/xml, text/xml'}
  if(id==='alpaca'){
    if(!keys.every(k=>typeof k==='string'&&/^[!-~]{1,512}$/.test(k)))return fail('unavailable')
    headers.Accept='application/json'
    headers['APCA-API-KEY-ID']=keys[0]
    headers['APCA-API-SECRET-KEY']=keys[1]
  }
  const control=new AbortController(), timer=setTimeout(()=>control.abort(),9000)
  let received=false
  try{
    const response=await fetchImpl(url,{method:'GET',redirect:'manual',headers,signal:control.signal})
    received=true
    if(response.status!==200||response.redirected) {
      await response.body?.cancel().catch(()=>{})
      return fail(response.status===429?'throttled':[401,403].includes(response.status)?'denied':'unavailable')
    }
    const raw=await read(response)
    if(id==='alpaca'&&keys.some(k=>raw.includes(k)))return fail('invalid')
    const rows=id==='alpaca'?alpaca(raw,symbol):rss(raw,id)
    const items=rows.map(row=>parse(row,id,symbol,end)).filter(Boolean)
    if(id==='alpaca'&&keys.some(k=>JSON.stringify(items).includes(k)))return fail('invalid')
    return {id,status:'ok',items}
  }catch{return fail(control.signal.aborted?'timeout':received?'invalid':'unavailable')}
  finally{clearTimeout(timer)}
}
function sameStory(a,b){
  if(a.url===b.url||a.key===b.key)return true
  if(a.words.size<6||b.words.size<6)return false
  let shared=0
  for(const w of a.words)if(b.words.has(w))shared++
  return shared/Math.max(a.words.size,b.words.size)>=0.85
}
function aggregate(symbol,asOf,end,results){
  const sources=results.map(({id,status,items})=>({id,status,count:items.length}))
  const all=results.flatMap(s=>s.items)
  // Prefer labeled originals to unknown aggregators. Earliest publication
  // controls freshness even when a syndicator republishes the same story.
  const unique=[]
  for(const row of all.sort((a,b)=>a.publishedAt.localeCompare(b.publishedAt))){
    const key=normalize(row.title)
    const x={...row,key,words:new Set(key.split(' '))}
    const prior=unique.find(p=>sameStory(p,x))
    if(prior){
      if(prior.family==='unknown'&&row.family!=='unknown'){
        prior.publisher=row.publisher
        prior.family=row.family
        prior.attributionUrl=row.url
      }
      if(!prior.channels.includes(row.source))prior.channels.push(row.source)
      continue
    }
    unique.push({...x,channels:[row.source]})
  }
  const rows=unique.reverse().map(({words,key,...row})=>row)
  const channels7d=new Set(rows.flatMap(row=>row.channels)).size
  const recent=rows.filter(x=>Date.parse(x.publishedAt)>=end-48*HOUR&&x.family!=='unknown')
  const families48h=new Set(recent.map(x=>x.family)).size
  const chosen=new Set(), families=new Set(), channels=new Set()
  for(const row of recent)if(!families.has(row.family)&&families.size<2){chosen.add(row);families.add(row.family)}
  for(const row of rows)for(const channel of row.channels)if(!channels.has(channel)){chosen.add(row);channels.add(channel)}
  for(const row of rows)if(chosen.size<12)chosen.add(row)
  const status=channels7d>=2&&families48h>=2?'ready':rows.length?'partial':'missing'
  return {symbol,asOf,status,sources,channels7d,families48h,unique7d:rows.length,
    duplicateCount:all.length-rows.length,items:rows.filter(row=>chosen.has(row))}
}
export async function news(symbol,asOf,env={},fetchImpl=fetch){
  const end=stamp(asOf)
  if(typeof symbol!=='string'||!Object.hasOwn(names,symbol)||!Number.isFinite(end)||
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(asOf))throw Error('invalid news request')
  const issuer=names[symbol].split('|')[0]
  const query=new URLSearchParams({q:'"'+issuer+'" stock when:7d',hl:'en-US',gl:'US',ceid:'US:en'})
  const api=new URLSearchParams({symbols:symbol,start:new Date(end-168*HOUR).toISOString(),
    end:new Date(end-16*60000).toISOString(),limit:'50',sort:'desc',include_content:'false'})
  return aggregate(symbol,asOf,end,await Promise.all([
    load('google','https://news.google.com/rss/search?'+query,symbol,end,fetchImpl),
    load('yahoo','https://feeds.finance.yahoo.com/rss/2.0/headline?s='+symbol+'&region=US&lang=en-US',symbol,end,fetchImpl),
    load('alpaca','https://data.alpaca.markets/v1beta1/news?'+api,symbol,end,fetchImpl,
      [env?.APCA_API_KEY_ID,env?.APCA_API_SECRET_KEY]),
  ]))
}

// Recheck bounded cached metadata using the same topical and publication tests.
// Never relabel an archived Yahoo or Google item as a second collection channel.
export function supplementNews(live,archive){
  if(!live||live.status==='ready')return live
  const {symbol,asOf}=live,end=Date.parse(asOf)
  if(!Object.hasOwn(names,symbol)||!Number.isFinite(end))throw Error('invalid cutoff')
  const feeds=['google','yahoo','alpaca'].map(id=>{
    const selected=live.items.filter(row=>row.channels.includes(id))
      .map(row=>({...row,source:id,origin:'live'}))
    const entry=archive?.[id==='google'?'google_news':id]
    const retrieval=stamp(entry?.record?.retrieved_at)
    if(entry?.record?.status==='ok'&&retrieval<=end&&retrieval>=end-7*24*HOUR){
      for(const item of entry.items){
        if(stamp(item.published_at)>retrieval)continue
        const copy=parse({title:clean(item.title),date:item.published_at,publisher:clean(item.publisher),url:item.url},id,symbol,end)
        if(copy)selected.push({...copy,origin:'prior_collection',retrievedAt:entry.record.retrieved_at})
      }
    }
    return {id,items:selected,status:'rechecked'}
  })
  const merged=aggregate(symbol,asOf,end,feeds)
  if(merged.status!=='ready'&&merged.unique7d<=live.unique7d)return live
  return {...merged,sources:live.sources,liveStatus:live.status,liveCount:live.unique7d,
      basis:'live_and_archive_sample',archiveRetrieved:[...new Set(feeds.flatMap(x=>x.items.map(row=>row.retrievedAt)).filter(Boolean))]}
}
