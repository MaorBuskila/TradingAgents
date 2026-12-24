// Separate Reddit-derived aggregate context. Never vote in the strict
// two-platform measure. Both providers may sample the same comments.
// https://tradestie.com/apps/reddit/api/ (credit https://tradestie.com/)
// https://apewisdom.io/api/docs/ , https://apewisdom.io/methodology/
const UNIVERSE=new Set(('NVDA AAPL MSFT AMZN GOOGL META TSLA AVGO AMD INTC QCOM MU AMAT LRCX ADI TXN CSCO ORCL CRM IBM '+
  'ADBE NFLX COST WMT HD NKE MCD SBUX KO PEP PG JNJ PFE MRK ABBV LLY UNH JPM BAC GS V MA XOM CVX CAT GE BA DIS CRH CTSH').split(' '))
const now=()=>new Date().toISOString()
const num=v=>typeof v==='string'&&/^-?\d+(?:\.\d+)?$/.test(v)?Number(v):typeof v==='number'?v:NaN
const uint=v=>Number.isSafeInteger(num(v))&&num(v)>=0
const base=(id,url,asOf)=>({id,url,asOf,sourceTimestamp:null,eligibleForScore:false,
  pointInTimeVerified:false,bySymbol:{},count:0,status:'empty',issues:[]})
function finish(r){
  r.count=Object.keys(r.bySymbol).length
  r.status=r.issues.length?(r.count?'partial':r.issues[0]):r.count?'ok':'empty'
  r.observedAt=now()
  return r
}
async function get(url,fn){
  const ctl=new AbortController(),timer=setTimeout(()=>ctl.abort(),14000)
  try{
    const res=await fn(url,{headers:{Accept:'application/json'},method:'GET',redirect:'error',credentials:'omit',signal:ctl.signal})
    if(res.status!==200){await res.body?.cancel().catch(()=>{});return {error:'http_'+res.status}}
    if(!res.body||!/application\/(?:[a-z0-9.\-]+\+)?json\b/i.test(res.headers.get('content-type')||''))return {error:'invalid_response'}
    const reader=res.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true})
    let size=0,raw=''
    try{
      for(;;){
        const {done,value}=await reader.read()
        if(done)break
        if((size+=value.length)>128*1024)return {error:'too_large'}
        raw+=decoder.decode(value,{stream:true})
      }
      return {data:JSON.parse(raw+decoder.decode())}
    }catch{return {error:ctl.signal.aborted?'timeout':'invalid_response'}}
    finally{await reader.cancel().catch(()=>{})}
  }catch{return {error:ctl.signal.aborted?'timeout':'unreachable'}}
  finally{clearTimeout(timer)}
}
function duplicate(r,symbol,seen){
  if(!UNIVERSE.has(symbol))return true
  if(seen.has(symbol)){delete r.bySymbol[symbol];r.issues.push('duplicate_symbol');return true}
  seen.add(symbol)
  return false
}
async function trade(asOf,fn){
  const d=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',
      year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date(asOf)).map(p=>[p.type,p.value]))
  const day=[d.year,d.month,d.day].join('-')
  const r={...base('tradestie','https://tradestie.com/api/v1/apps/reddit?date='+day,asOf),
      day,credit:'https://tradestie.com/',scope:'WallStreetBets daily top 50, vendor polarity'}
  const {data,error}=await get(r.url,fn)
  if(error||!Array.isArray(data)||data.length>50)r.issues.push(error||'invalid_response')
  else {
    const seen=new Set()
    for(const row of data){
      const symbol=row?.ticker
      if(typeof symbol!=='string'){r.issues.push('invalid_response');continue}
      if(duplicate(r,symbol,seen))continue
      const comments=num(row.no_of_comments),polarity=num(row.sentiment_score),sentiment=row.sentiment
      if(!uint(comments)||!comments||!(Math.abs(polarity)<=1)||
        !['Bullish','Bearish','Neutral'].includes(sentiment)||
        (sentiment==='Bullish'&&polarity<0)||(sentiment==='Bearish'&&polarity>0)||
        (row.date!==undefined&&row.date!==day)){r.issues.push('invalid_response');continue}
      r.bySymbol[symbol]={symbol,comments,polarity,sentiment}
    }
  }
  return finish(r)
}
async function ape(asOf,fn){
  const root='https://apewisdom.io/api/v1.0/filter/all-stocks/page/'
  const r={...base('apewisdom',root+'1',asOf),pagesRead:0,pages:null,
    scope:'Reddit stocks boards, current attention only',credit:'https://apewisdom.io/'}
  const seen=new Set(),start=Date.now()
  for(let page=1;page<=10;page++){
    if(Date.now()-start>29000){r.issues.push('timeout');break}
    const {data:d,error}=await get(root+page,fn)
    if(error||num(d?.current_page)!==page||!uint(d?.pages)||!Array.isArray(d?.results)||d.results.length>100||
      (num(d.pages)<page&&(page>1||d.results.length>0))){r.issues.push(error||'invalid_response');break}
    if(page===1)r.pages=num(d.pages)
    if(num(d.pages)!==r.pages){r.issues.push('page_count_changed');break}
    r.pagesRead++
    for(const row of d.results){
      const symbol=row?.ticker
      if(typeof symbol!=='string'){r.issues.push('invalid_response');continue}
      if(duplicate(r,symbol,seen))continue
      const rank=num(row.rank),mentions=num(row.mentions),upvotes=num(row.upvotes)
      const prior=row.mentions_24h_ago
      if(!uint(rank)||!rank||!uint(mentions)||!Number.isSafeInteger(upvotes)||
        (prior!=null&&!uint(prior))){r.issues.push('invalid_response');continue}
      r.bySymbol[symbol]={symbol,rank,mentions,upvotes,mentions24hAgo:prior==null?null:num(prior),page}
    }
    if(page>=r.pages)break
    if(page===10)r.issues.push('page_cap')
  }
  return finish(r)
}
export async function extra(asOf,fetchImpl=fetch){
  if(typeof asOf!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?(?:Z|[+-]\d\d:\d\d)$/.test(asOf)||!Number.isFinite(Date.parse(asOf)))throw Error('invalid_request')
  const [tradestie,apewisdom]=await Promise.all([trade(asOf,fetchImpl),ape(asOf,fetchImpl)])
  return {asOf,observedAt:now(),tradestie,apewisdom}
}
