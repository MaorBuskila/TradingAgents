// v23.13 public, bounded 24-hour sample. This is a *different* panel from
// archived TradingView/Stocktwits tags. Never pool historical and live votes.
// docs.joinmastodon.org/methods/timelines/ , hn.algolia.com/api , and
// github.com/bluesky-social/atproto/blob/main/lexicons/app/bsky/feed/searchPosts.json
const DAY=86400000, MAX=1536*1024
const ISO=/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?(?:Z|[+-]\d\d:\d\d)$/
const time=x=>typeof x==='string'&&ISO.test(x)?Date.parse(x):NaN
const id=x=>typeof x==='string'&&!!x.trim()&&x.length<=512
const clean=html=>typeof html!=='string'||html.length>10000?'':html.replace(/<\/?(?:p|br|div)\b[^>]{0,300}>/gi,' ').replace(/<[^>]{1,1000}>/g,'')
  .replace(/&(?:#39|apos);/gi,"'").replace(/&(?:#36|dollar);/gi,'$').replace(/&(?:nbsp|#160);/gi,' ')
  .replace(/&(?:quot|#34);/gi,'"')
function sources(symbol,now){
  const tag=encodeURIComponent('$'+symbol)
  return [
    {id:'bluesky',limit:100,
      url:'https://public.api.bsky.app/xrpc/app.bsky.feed.searchPosts?q='+tag+'&sort=latest&limit=100',
      rows:d=>d?.posts,more:d=>!!d?.cursor,
      map:p=>{
        const r=p?.record,a=p?.author?.did
        if (!id(a)||!a.startsWith('did:')||r?.$type!=='app.bsky.feed.post'||
            !id(p?.uri)||!p.uri.startsWith('at://'+a+'/app.bsky.feed.post/')||
            p.author.labels?.some?.(x=>['bot','spam','!no-unauthenticated'].includes(x?.val))||
            (p?.indexedAt!==undefined&&!(time(p.indexedAt)<=now))||
            r.embed?.$type?.includes?.('record')) return null
        return {author:a,key:p.uri,date:r.createdAt,body:r.text}
      }},
    {id:'mastodon',limit:40,
      url:'https://mastodon.social/api/v1/timelines/tag/'+symbol.toLowerCase()+'?limit=40',
      rows:d=>d,more:()=>false,
      map:p=>{
        if (p?.visibility!=='public'||p.reblog||p.account?.bot||p.quote||
            (p.edited_at!=null&&!(time(p.edited_at)<=now)))return null
        return {author:p.account?.id,key:p.id,date:p.created_at,body:clean(p.content)}
      }},
    {id:'hackernews',limit:100,
      url:'https://hn.algolia.com/api/v1/search_by_date?tags=comment&query='+tag+
        '&hitsPerPage=100&numericFilters=created_at_i%3E%3D'+Math.floor((now-DAY)/1000)+
        '%2Ccreated_at_i%3C%3D'+Math.floor(now/1000),
      rows:d=>d?.hits,more:d=>d?.nbPages>1,
      map:p=>p?.author==='[deleted]'?null:{author:p?.author,key:p?.objectID,date:p?.created_at,body:clean(p?.comment_text)}},
  ]
}
// Acronyms that unambiguously identify the company when explicitly
// accompanied by investing context. Omit short tickers and common words.
const HASH=new Set(['NVDA','AAPL','MSFT','AMZN','GOOGL','TSLA','AVGO','INTC',
  'QCOM','AMAT','LRCX','CSCO','ORCL','ADBE','NFLX','SBUX','ABBV','CTSH'])
const marketContext=/\b(?:STOCKS?|INVESTING|SHARES|EQUITIES|NASDAQ|NYSE|STOCKMARKET)\b/
const contextTags=/#(?:STOCKS?|INVESTING|SHARES|EQUITIES|NASDAQ|NYSE|STOCKMARKET)\b/g
function tagged(symbol,body){
  if(typeof body!=='string'||body.length>5000)return
  const text=body.normalize('NFKC').replace(/https?:\/\/\S+/gi,' ').replace(/\s+/g,' ').trim()
  const upper=text.toUpperCase().replaceAll('’',"'")
  const tags=new Set([...upper.matchAll(/\$([A-Z][A-Z0-9]*(?:[.-][A-Z0-9]+)*)\b/g)].map(m=>m[1]))
  const hash=[...upper.replace(contextTags,'').matchAll(/#([A-Z][A-Z0-9_]*(?:[.-][A-Z0-9]+)*)\b/g)]
    .map(m=>m[1]).filter(t=>!['BULLISH','BEARISH'].includes(t))
  if(hash.some(t=>t!==symbol))return
  if(tags.size){if(tags.size!==1||!tags.has(symbol))return}
  else if(!HASH.has(symbol)||!hash.includes(symbol)||!marketContext.test(upper))return
  const direction=upper.match(/\b(BULLISH|BEARISH)\b/g)||[]
  const mention={text}
  if(!direction.length||new Set(direction).size!==1)return mention
  if(/\b(?:NO|NOT|NEVER|ISN'T|AREN'T|WASN'T|DON'T|HARDLY|FORMERLY|IF|UNLESS|RT|NEWS|POLL|ANALYSTS?|SAYS?|SIGNALS?|BOT|MAYBE|COULD|WOULD)\b|[?"“”]/.test(upper))return mention
  // Only first-person declarations, stand-alone labels and explicit
  // ticker + direction pairs. No broad positive/negative word scoring.
  const t=upper.replace(contextTags,' ').replaceAll('$'+symbol,' TICKER ').replaceAll('#'+symbol,' TICKER ')
    .replace(/[,;:!|.\-–—]/g,' ').replace(/\s+/g,' ').trim()
  if(!/^(?:TICKER )?#?(?:BULLISH|BEARISH)(?: (?:ON )?TICKER)?$/.test(t)&&
     !/^(?:TICKER )?(?:I'M|I AM|I REMAIN|STILL) (?:STILL |VERY |STRONGLY )?#?(?:BULLISH|BEARISH) (?:ON )?TICKER\b/.test(t)&&
     !/^TICKER (?:I'M|I AM|I REMAIN) (?:STILL |VERY |STRONGLY )?#?(?:BULLISH|BEARISH)\b/.test(t)&&
     !/^(?:TICKER #(?:BULLISH|BEARISH)|#(?:BULLISH|BEARISH) TICKER)\b/.test(t))return mention
  return {text,direction:direction[0]==='BULLISH'?1:-1}
}
async function read(source,fetchImpl){
  const controller=new AbortController()
  const timer=setTimeout(()=>controller.abort(),6000)
  try{
    const res=await fetchImpl(source.url,{method:'GET',headers:{Accept:'application/json'},
      signal:controller.signal,redirect:'error',credentials:'omit'})
    if(res.status!==200){
      await res.body?.cancel().catch(()=>{})
      return {failure:'http_'+res.status}
    }
    if(!res.body||!/application\/(?:[a-z0-9.\-]+\+)?json\b/i.test(res.headers.get('content-type')||''))return {failure:'invalid_response'}
    const reader=res.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true})
    let raw='',size=0
    try{
      for(;;){
        const {value,done}=await reader.read()
        if(done)break
        if((size+=value.byteLength)>MAX)return {failure:'too_large'}
        raw+=decoder.decode(value,{stream:true})
      }
      const doc=JSON.parse(raw+decoder.decode()),rows=source.rows(doc)
      if(!Array.isArray(rows)||rows.length>source.limit)return {failure:'invalid_response'}
      return {rows,capped:rows.length===source.limit||source.more(doc)}
    }catch{return {failure:controller.signal.aborted?'timeout':'invalid_response'}}
    finally{await reader.cancel().catch(()=>{})}
  }catch{return {failure:controller.signal.aborted?'timeout':'unreachable'}}
  finally{clearTimeout(timer)}
}
function sample(source,data,symbol,now,shared){
  const result={id:source.id,url:source.url,status:data.failure||'ok',scanned:data.rows?.length||0,
    capped:data.capped??false,count:0,authors:0,bullish:0,bearish:0,duplicates:0,conflicts:0,
    firstAt:null,lastAt:null,qualified:false}
  if(data.failure)return result
  const messages=new Set(),voters=new Map()
  for(const entry of data.rows){
    let item
    try{item=source.map(entry)}catch{continue}
    if(!item||!id(item.key)||!id(item.author))continue
    const ms=time(item.date)
    if(!(ms>now-DAY&&ms<=now))continue
    if(messages.has(item.key)){result.duplicates++;continue}
    messages.add(item.key)
    const m=tagged(symbol,item.body)
    if(!m)continue
    result.count++
    const date=new Date(ms).toISOString()
    if(!result.firstAt||date<result.firstAt)result.firstAt=date
    if(!result.lastAt||date>result.lastAt)result.lastAt=date
    if(!m.direction)continue
    // Remove long repeated/cross-posted copies. Short bare labels are
    // expected to coincide. Identities never leave this stack frame.
    const copy=m.text.toLowerCase().replace(/[$#]/g,'').replace(/[^a-z0-9]+/g,' ').trim()
    if(copy.length>32&&shared.has(copy)){result.duplicates++;continue}
    if(copy.length>32)shared.add(copy)
    const previous=voters.get(item.author)
    if(previous!==undefined){
      result.duplicates++
      if(previous!==m.direction)voters.set(item.author,0)
    }else voters.set(item.author,m.direction)
  }
  for(const v of voters.values()){
    if(v>0)result.bullish++
    else if(v<0)result.bearish++
    else result.conflicts++
  }
  result.authors=result.bullish+result.bearish
  result.qualified=result.authors>=5
  return result
}
export async function social(symbol,asOf,env,fetchImpl=fetch){
  const now=time(asOf)
  if(typeof symbol!=='string'||!/^[A-Z]{1,5}$/.test(symbol)||!Number.isFinite(now))throw Error('invalid_request')
  const feeds=sources(symbol,now)
  const raw=await Promise.all(feeds.map(s=>read(s,fetchImpl)))
  const shared=new Set()
  const samples=feeds.map((s,i)=>sample(s,raw[i],symbol,now,shared))
  const ok=samples.filter(s=>s.qualified)
  const score=ok.length>=2?ok.reduce((a,s)=>a+(s.bullish-s.bearish)/s.authors,0)/ok.length:null
  const count=samples.reduce((a,s)=>a+s.count,0)
  return {symbol,asOf,from:new Date(now-DAY).toISOString(),status:score!==null?'ready':count?'partial':'missing',
    sources:samples,count,authors:samples.reduce((a,s)=>a+s.authors,0),qualifyingPlatforms:ok.length,
    score,method:'explicit-single-ticker-declarations-v1',minAuthors:5,minPlatforms:2}
}
