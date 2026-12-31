// Single NVDA lab. All GET destinations and symbols are fixed. No credential forwarding.
import archive from '../../cloud245/private/input.json' with {type:'json'}
import {alternate,corroborate} from './alternate.mjs'
import {companyFactsUrl,selectFiling,secHeaders,submissionsUrl,selectSubmission} from './filing.mjs'
import {documents,stockHistory,publicReport} from './fallback.mjs'
const DAY=86400000
const closed=new Set(('2024-01-01 2024-01-15 2024-02-19 2024-03-29 2024-05-27 2024-06-19 2024-07-04 2024-09-02 2024-11-28 2024-12-25 '+
 '2025-01-01 2025-01-09 2025-01-20 2025-02-17 2025-04-18 2025-05-26 2025-06-19 2025-07-04 2025-09-01 2025-11-27 2025-12-25 '+
 '2026-01-01 2026-01-19 2026-02-16 2026-04-03 2026-05-25 2026-06-19 2026-07-03 2026-09-07 2026-11-26 2026-12-25 '+
 '2027-01-01 2027-01-18 2027-02-15 2027-03-26 2027-05-31 2027-06-18 2027-07-05 2027-09-06 2027-11-25 2027-12-24').split(' '))
const day=t=>new Date(t).toISOString().slice(0,10)
const check=(ok,msg)=>{if(!ok)throw Error(msg)}
const session=d=>![0,6].includes(new Date(d).getUTCDay())&&!closed.has(d)
const validDay=d=>typeof d==='string'&&/^\d{4}-\d\d-\d\d$/.test(d)&&Number.isFinite(Date.parse(d))&&day(d)===d
// Historical windows extend before the supported live cutoff dates.
export function previousSession(d){
 check(validDay(d)&&d<='2027-12-31','invalid session cutoff')
 let t=Date.parse(d)-DAY
 while(!session(day(t)))t-=DAY
 check(day(t)>='2024-01-01','outside history calendar')
 return day(t)
}
// Conservative EOD embargo until 23:00 UTC, including on abbreviated sessions.
export function lastSession(now){
 let t=now-23*3600000
 if(day(t)<'2026-01-01'||day(t)>'2027-12-31')return null
 while(!session(day(t)))t-=DAY
 return day(t)
}
const hash=async v=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(v)))),n=>n.toString(16).padStart(2,'0')).join('')
const urls={
 prices:'https://query1.finance.yahoo.com/v8/finance/chart/NVDA?interval=1d&range=5y&includePrePost=false',
 confirmation:'https://api.nasdaq.com/api/quote/NVDA/historical?assetclass=stocks&limit=10',
 sec:companyFactsUrl,
 dff:'https://fred.stlouisfed.org/graph/fredgraph.csv?id=DFF'
}
export function verifiedHistory(y,n,end){
 check(end,'calendar unavailable')
 const r=y?.chart?.result?.[0],meta=r?.meta,ref=n?.data
 check(meta?.symbol&&ref?.symbol,"price metadata unavailable")
 check(meta?.symbol==='NVDA'&&meta.currency==='USD'&&meta.exchangeTimezoneName==='America/New_York'&&meta.dataGranularity==='1d'&&ref?.symbol==='NVDA','symbol or instrument mismatch')
 const a=r.indicators.quote[0],ts=r.timestamp
 check(Array.isArray(ts)&&ts.length>=500,'insufficient history')
 const out=[]
 for(let i=0;i<ts.length;i++){
   const d=day(ts[i]*1000)
   if(d>end)continue
   const bar={day:d,symbol:'NVDA'}
   for(const key of ['open','high','low','close','volume'])bar[key]=a[key][i]
   out.push(bar)
 }
 const history=out.slice(-500)
 let t=Date.parse(end)
 check(history.length===500,'insufficient final bars')
 for(let j=499;j>=0;j--){
   const b=history[j]
   while(!session(day(t)))t-=DAY
   check(b.day===day(t),'missing, duplicate or stale session')
   t-=DAY
   check([b.open,b.high,b.low,b.close].every(x=>Number.isFinite(x)&&x>0&&x>=b.low&&x<=b.high)&&Number.isSafeInteger(b.volume)&&b.volume>0,'invalid OHLCV')
 }
 for(const b of history.slice(-2)){
   const stamp=b.day.slice(5,7)+'/'+b.day.slice(8)+'/'+b.day.slice(0,4)
   const rows=ref.tradesTable?.rows?.filter(x=>x.date===stamp)
   check(rows?.length===1&&Math.abs(Number(String(rows[0].close).replace(/[$,]/g,''))-b.close)<.0051,'unconfirmed close')
 }
 return history
}
function indicators(a){
 const c=a.map(x=>x.close),avg=(x,n)=>x.slice(-n).reduce((s,v)=>s+v,0)/n
 const ema=(x,k)=>{let v=x[0];return x.map(y=>(v+=k*(y-v)))}
 const tr=a.slice(1).map((x,i)=>Math.max(x.high,c[i])-Math.min(x.low,c[i]))
 const change=c.slice(1).map((x,i)=>x-c[i])
 const wild=x=>x.slice(14).reduce((v,n)=>(13*v+n)/14,avg(x.slice(0,14),14))
 const up=wild(change.map(x=>Math.max(0,x))),down=wild(change.map(x=>Math.max(0,-x)))
 const slow=ema(c,2/27),diff=ema(c,2/13).map((v,i)=>v-slow[i])
 const macd=diff.at(-1),macds=ema(diff,2/10).at(-1)
 return {rsi_14:up+down?100*up/(up+down):null,atr:wild(tr),macd,macds,macdh:macd-macds,
   ...Object.fromEntries([20,50,100,200].filter(n=>n<=c.length).map(n=>['close_'+n+'_sma',avg(c,n)]))}
}
function policy(body,asOf){
 const lines=body.trim().split(/\r?\n/)
 check(lines.shift()?.endsWith(',DFF'),'wrong FRED series')
 for(const line of lines.reverse()){
   const [date,v]=line.split(',')
   if(validDay(date)&&date<asOf.slice(0,10)&&/^\d+(\.\d+)?$/.test(v)&&Number(v)<100){
     check(Date.parse(asOf)-Date.parse(date)<10*DAY,'stale DFF')
     return {title:'FRED · DFF',url:urls.dff,date,effective_pct:Number(v),note:'ריבית אפקטיבית יומית, בנפרד מטווח היעד.'}
   }
 }
 throw Error('missing DFF')
}
export async function collect({get=fetch,now=Date.now(),extended=false}={}){
 const asOf=new Date(now).toISOString(),expectedDay=lastSession(now),errors={},refreshed=[]
 check(asOf.slice(0,10)>=archive.sources.prices.date,'archive beyond cutoff')
 const out=structuredClone(archive)
 for(const s of Object.values(out.sources))s.origin='archive'
 const results={}
 let requests=0
 const request=async([key,url])=>{
   requests++
   const html=Object.hasOwn(documents,key)
   try{
    const res=await get(url,{method:'GET',redirect:'error',signal:AbortSignal.timeout(8000),headers:{...(['sec','submissions','publicReport'].includes(key)?secHeaders:{}),Accept:html?'text/html':key==='dff'?'text/csv':'application/json'}})
    check(res.ok,'HTTP '+res.status)
    results[key]=html||key==='dff'?await res.text():await res.json()
   }catch(e){errors[key]=/^HTTP \d+$/.test(e.message)?e.message:'fetch failed'}
 }
 await Promise.all(Object.entries(urls).map(request))
 // Fallback on unavailability only. Never override contradictory provider data.
 let submission
 async function filingFallback(){
   if(!errors.sec||errors.sec==='HTTP 429')return
   if(extended){
     await request(['submissions',submissionsUrl])
     if(errors.submissions==='HTTP 429')return
     if(!errors.submissions){
       try{submission=selectSubmission(results.submissions,asOf,archive.sources.sec)}
       catch{errors.submissions='invalid SEC metadata';return}
     }
   }
   await request(['publicReport',submission?.documentUrl??documents.publicReport])
 }
 await Promise.all([filingFallback(),(errors.prices||errors.confirmation)&&request(['publicPrices',documents.publicPrices])])
 const add=(key,value)=>{out.sources[key]={...value,origin:'refresh',retrievedAt:new Date().toISOString()};refreshed.push(key)}
 try{
   const history=verifiedHistory(results.prices,results.confirmation,expectedDay)
   const priceId=await hash(history)
   Object.assign(out,{priceId,history50:history,bars:history.slice(-2),source:'Yahoo Finance · Nasdaq close check',basis:'raw',
    indicators:indicators(history),indicatorHistoryCount:500,quality:{status:'ok',independentConfirmation:true,issues:[],warnings:['Only two latest closes cross-checked']}})
   add('prices',{title:'NVDA · 500',date:expectedDay,url:urls.prices,note:'500 נרות יומיים. שתי הסגירות האחרונות הוצלבו.'})
   add('confirmation',{title:'Nasdaq',date:expectedDay,url:urls.confirmation,note:'אימות שתי סגירות בלבד.'})
   out.limitations=['Yahoo vendor closes. No dividend reinvestment. Unverified corporate action adjustments. No execution.']
 }catch(e){
   errors.validation=e.message.startsWith('Cannot')?'invalid provider response':e.message
   out.quality.status='historical'
   out.limitations.push('Historical lab snapshot only. No current price or final-bar claim. Block trading signals.')
 }
 try{if(results.sec){
   const sec=selectFiling(results.sec,asOf,archive.sources.sec)
   if(archive.sources.sec.url.includes(sec.accession.replaceAll('-','')))out.sources.secArchive=out.sources.sec
   add('sec',sec)
 }}catch{errors.sec='unverified filing'}
 try{if(results.dff)add('dff',policy(results.dff,asOf))}catch{errors.dff='unverified DFF'}
 if(results.publicReport){
  try{
    const sec=publicReport(results.publicReport,asOf,archive.sources.sec,submission)
    out.sources.secArchive=out.sources.sec
    add('sec',sec)
  }catch(e){errors.publicReport=e.message}
 }
 let priceFinal=refreshed.includes('prices')
 if(results.publicPrices&&!priceFinal){
  try{
   const previous=d=>lastSession(Date.parse(d+'T00:00:00Z'))
   const history=stockHistory(results.publicPrices,expectedDay,previous)
   const ref=results.confirmation?.data
   if(results.confirmation){
    check(ref?.symbol==='NVDA','confirmation symbol mismatch')
    for(const b of history.slice(-2)){
     const stamp=b.day.slice(5,7)+'/'+b.day.slice(8)+'/'+b.day.slice(0,4)
     const rows=ref.tradesTable?.rows?.filter(x=>x.date===stamp)
     check(rows?.length===1&&Math.abs(Number(String(rows[0].close).replace(/[$,]/g,''))-b.close)<.0051,'unconfirmed close')
    }
   }
   if(results.prices)verifiedHistory(results.prices,{data:{symbol:'NVDA',tradesTable:{rows:history.slice(-2).map(x=>({date:x.day.slice(5,7)+'/'+x.day.slice(8)+'/'+x.day.slice(0,4),close:x.close}))}}},expectedDay)
   const confirmed=!!(ref||results.prices)
   Object.assign(out,{priceId:await hash(history),history50:history,bars:history.slice(-2),source:'Stock Analysis',basis:'raw',
    indicators:indicators(history),indicatorHistoryCount:50,quality:{status:confirmed?'ok':'unconfirmed',independentConfirmation:confirmed,issues:[],warnings:['50 sessions only']}})
   add('prices',{title:'Stock Analysis · NVDA',date:expectedDay,url:documents.publicPrices,note:confirmed?'שתי סגירות הוצלבו.':'מקור בודד, ללא אימות סופיות.'})
   if(confirmed)add('confirmation',{title:ref?'Nasdaq':'Yahoo Finance',date:expectedDay,url:ref?urls.confirmation:urls.prices,note:'אימות שתי סגירות בלבד.'})
   out.limitations=['50 published closes only. Corporate actions not verified. No execution.',confirmed?'Only two recent closes cross-checked.':'Single price source. No finality or trading signals.']
   priceFinal=confirmed
  }catch(e){errors.publicPrices=e.message.startsWith('Cannot')?'invalid price source':e.message}
 }
 // New publishers may replace an outage, never contradict a received quote.
 if(extended&&expectedDay&&errors.prices&&errors.confirmation&&errors.publicPrices&&!refreshed.includes('prices')){
   const counted=(url,opts)=>{check(requests<9,'request cap');requests++;return get(url,opts)}
   try{
     const previous=d=>lastSession(Date.parse(d+'T00:00:00Z'))
     const {history,url,title}=await alternate(counted,expectedDay,previous)
     const other=await corroborate(counted,history)
     check(other&&history.length===50&&history.at(-1).day===expectedDay,'unconfirmed alternate')
     Object.assign(out,{history50:history,bars:history.slice(-2),priceId:await hash(history),source:title,
       indicators:indicators(history),indicatorHistoryCount:50,quality:{status:'unconfirmed',independentConfirmation:false,issues:[],warnings:['Feed independence unknown']}})
     add('prices',{title,url,date:expectedDay})
     add('confirmation',{title:other.title,url:other.url,date:expectedDay})
     out.limitations=['50 raw closes. Two publishers agree on the latest two closes. No settlement or corporate action confirmation.']
   }catch(e){errors.alternate=String(e.message).slice(0,120)}
 }
 out.price_as_of=priceFinal?expectedDay+'T23:00:00.000Z':asOf
 out.limitations.push('Only sources marked refresh were fetched successfully. Archive records are dated context. Price timestamp denotes confirmation cutoff or attempted lookup.')
 out.dataQuality={asOf,expectedDay,requests,refreshed,errors,priceFinal,mode:priceFinal?'verified':refreshed.includes('prices')?'unconfirmed':'historical'}
 delete out.manifest
 out.manifest=await hash(out)
 return out
}
