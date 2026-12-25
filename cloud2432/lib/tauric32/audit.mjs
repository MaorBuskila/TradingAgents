// Immutable, single-run audit. No trading, model, research or write endpoints.
const root='https://api.tauric.ai/v1'
const bucketKey='engine/2432/dec24-meter2/'
const names=['NVDA','MSFT','AAPL','AMZN','GOOGL']
const day='2026-12-24'
const num=v=>Number.isFinite(v)?v:null
const round=v=>num(v)===null?null:+v.toFixed(5)
const date=x=>typeof x==='string'&&/^\d{4}-\d\d-\d\d$/.test(x)?x:null
const rows=x=>Array.isArray(x?.data)?x.data:[]
const sec='/securities/NVDA/'
const routes={financials:sec+'financials',filings:sec+'filings?form=10-Q&limit=2',profile:sec+'profile',
 analyst:sec+'analyst',holders:sec+'institutional-holders?limit=5',actions:sec+'corporate-actions',
 news:'/news?instrument=security%3ANVDA&limit=10',series:'/series?q=inflation&limit=5',
 curve:'/markets/rates/yield-curve',market:'/markets/equity/history?date='+day+'&limit=5',
 quote:sec+'quote'}
for(const s of names){
 routes[s+'H']='/securities/'+s+'/history?interval=1d&end='+day+'&limit=500'
 routes[s+'T']='/securities/'+s+'/technicals'
}
const stages=[['NVDAH','NVDAT','quote'],Object.keys(routes).slice(0,10),names.slice(1).flatMap(s=>[s+'H',s+'T'])]
const ceiling=100
// Includes control requests and up to three dependent lookups. No retries.
export const bound=stages.flat().length+3+2*stages.length
const valid=(x,s)=>x?.instrument?.key==='security:'+s&&x.instrument.currency==='USD'
export function compare(s,h,t,local){
 if(!valid(h,s))return {error:'invalid_history'}
 const bars=rows(h),byDay=new Map(bars.map(b=>[date(b.date),b]))
 if(!bars.length||byDay.has(null)||byDay.size!==bars.length||bars.some(b=>!(num(b.close)>0)))return {error:'invalid_bars'}
 const paired=local.bars.filter(b=>byDay.has(b.day))
 const gaps=paired.map(b=>Math.abs(byDay.get(b.day).close/b.close-1)*100)
 const volumes=paired.filter(b=>b.volume>0&&num(byDay.get(b.day).volume)!==null).map(b=>Math.abs(byDay.get(b.day).volume/b.volume-1)*100)
 const last=byDay.get(day),ind={}
 if(valid(t,s)&&date(t.through)===day)for(const [a,b] of Object.entries({rsi:'rsi_14',macd:'macd',macd_signal:'macds',macd_histogram:'macdh',atr:'atr',sma_50:'close_50_sma',sma_200:'close_200_sma'})){
   if(num(t[a])!==null&&num(local.indicators[b])!==null)ind[a]=[round(t[a]),round(local.indicators[b])]
 }
 return {basis:['unadjusted','split_dividend_adjusted'].includes(h.price_basis)?h.price_basis:null,
 count:bars.length,matched:paired.length,settled:bars.filter(b=>b.status==='settled').length,
 latest:[num(last?.close),num(last?.volume),last?.status==='settled'],more:!!h.next_cursor,
 closeWithinCent:paired.filter(b=>Math.abs(byDay.get(b.day).close-b.close)<=.0100001).length,
 maxCloseGapPct:round(Math.max(...gaps)),volumePairs:volumes.length,maxVolumeGapPct:round(Math.max(...volumes)),
 technicalDate:date(t?.through),ind}
}
function usage(x){
 const get=id=>x?.account?.pools?.find(p=>p.id===id)
 const d=get('data'),a=get('ai')
 // Data is charged per successful response. If held is omitted, keep a full
 // extra audit in reserve. Never infer an available AI balance.
 const reserve=d?.held==null?bound:d.held
 if(![d?.used,reserve,d?.allowance,a?.used].every(v=>Number.isFinite(v)&&v>=0))throw Error('quota')
 return {data:d.used,ai:a.used,held:num(d.held),remaining:d.allowance-d.used-reserve}
}
export async function audit(env,local,send=fetch){
 const bucket=env.BUCKET,key=env.TAURIC_KEY?.trim()
 if(!bucket||!key||bound>ceiling)return {error:'configuration'}
 const cached=await bucket.get(bucketKey+'report')
 if(cached)return {...await cached.json(),cached:true}
 const ticket=await bucket.put(bucketKey+'reserved',String(bound),{onlyIf:{etagDoesNotMatch:'*'}})
 if(!ticket)return {error:'already_reserved'}
 const out={bound,ceiling,stages:[],coverage:{},prices:{},http:{},attempts:0,trading_approved:false}
 const seen=new Set()
 async function get(label,path){
   if(!path||seen.has(path)&&path!=='/account/usage?limit=1'||out.attempts>=Math.min(bound,ceiling))throw Error('budget')
   seen.add(path);out.attempts++
   try{
    const r=await send(root+path,{method:'GET',headers:{Authorization:'Bearer '+key,Accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(8000)})
    out.http[label]=r.status
    if(r.ok)return await r.json()
   }catch{out.http[label]??=0}
   return null
 }
 try{
  for(const [i,list] of stages.entries()){
   const before=usage(await get('before'+i,'/account/usage?limit=1'))
   out.lastMeter=before
   if(before.remaining<list.length+3||before.data-(out.stages[0]?.before.data??before.data)+list.length+3>ceiling)throw Error('quota')
   const data={}
   for(let n=0;n<list.length;n+=3)await Promise.all(list.slice(n,n+3).map(async k=>{data[k]=await get(k,routes[k])}))
   if(i===1){
    const c=out.coverage,filing=rows(data.filings)[0],article=rows(data.news)[0],series=rows(data.series)[0]
    const acc=filing?.accession
    if(typeof acc==='string'&&/^\d{10}-\d{2}-\d{6}$/.test(acc)){
      const section=await get('section',sec+'filings/'+acc+'/sections/mdna')
      c.sectionChars=num(section?.chars)
      c.filing={accession:acc,filed:date(filing.filed),report:date(filing.report_date)}
    }
    if(typeof article?.id==='string'&&/^[a-zA-Z0-9_-]{1,128}$/.test(article.id)){
     const detail=await get('article','/news/'+article.id)
     c.article=!!detail?.title
    }
    if(typeof series?.key==='string'&&/^[a-zA-Z0-9_.:-]{1,100}$/.test(series.key)){
     const obs=await get('observations','/series/'+encodeURIComponent(series.key)+'/observations?limit=3')
     c.observations=rows(obs).length
    }
    Object.assign(c,{news:rows(data.news).length,sentiment:rows(data.news).filter(r=>r.annotations?.sentiment!=null).length,holders:rows(data.holders).length,analysts:num(data.analyst?.number_of_analysts),target:num(data.analyst?.target_mean_price),profile:!!data.profile?.sector,actions:rows(data.actions).length,curve:rows(data.curve).length,screen:rows(data.market).length,series:rows(data.series).length,financialConcepts:rows(data.financials).filter(x=>x.values?.length).length})
    for(const tag of ['Assets','NetIncomeLoss','RevenueFromContractWithCustomerExcludingAssessedTax','Revenues']){
      const v=rows(data.financials).find(x=>x.key==='us-gaap:'+tag)?.values?.[0]
      if(v?.unit?.currency==='USD'&&v.unit.kind==='currency'&&!v.unit.per&&num(v.unit.multiplier)>0&&num(v.value)!==null)c[tag]={end:date(v.period?.end),start:date(v.period?.start),value:v.value*v.unit.multiplier}
    }
   }else{
    for(const s of i===0?names.slice(0,1):names.slice(1)){
      try{out.prices[s]=compare(s,data[s+'H'],data[s+'T'],await local(s))}catch{out.prices[s]={error:'local_snapshot'}}
    }
    if(i===0&&valid(data.quote,'NVDA'))out.quote={day:date(data.quote.session_date),price:num(data.quote.price)}
   }
   const after=usage(await get('after'+i,'/account/usage?limit=1'))
   out.stages.push({before,after})
   if(after.ai!==out.stages[0].before.ai||after.data<before.data||after.data-out.stages[0].before.data>=ceiling)throw Error('counter')
   if(i===0&&(!out.prices.NVDA?.matched||!out.quote?.price||!Object.keys(out.prices.NVDA.ind).length))throw Error('pilot')
  }
  out.status='finished'
 }catch(e){out.status=['counter','quota','budget','pilot'].includes(e.message)?e.message:'stopped'}
 await bucket.put(bucketKey+'report',JSON.stringify(out))
 return out
}

// One separately reserved, period-specific reconciliation; never replay the main run.
export async function reconcile(env,send=fetch){
 const store=env.BUCKET,key=env.TAURIC_KEY?.trim(),prefix=bucketKey+'sec/'
 const cached=await store.get(prefix+'result')
 if(cached)return {...await cached.json(),cached:true}
 const report=await (await store.get(bucketKey+'report'))?.json()
 if(!key||report?.status!=='finished'||report.attempts>30||bound+3>ceiling)return {error:'missing_audit'}
 if(!await store.put(prefix+'lock','3',{onlyIf:{etagDoesNotMatch:'*'}}))return {error:'reserved'}
 const http=[]
 async function read(path){
   const res=await send(root+path,{method:'GET',headers:{Authorization:'Bearer '+key,Accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(9000)})
   http.push(res.status)
   if(!res.ok)throw Error('response')
   return res.json()
 }
 const out={http,facts:{}},meter='/account/usage?limit=1'
 try{
   const before=usage(await read(meter))
   if(before.remaining<1||before.data-report.stages[0].before.data>=ceiling||before.ai!==report.stages[0].before.ai)throw Error('budget')
   const result=await read(sec+'financials?concepts=us-gaap%3AAssets%2Cus-gaap%3ARevenues%2Cus-gaap%3ANetIncomeLoss&period_type=quarterly&limit=2')
   const after=usage(await read(meter))
   out.dataDelta=after.data-before.data
   out.aiDelta=after.ai-before.ai
   for(const tag of ['Assets','Revenues','NetIncomeLoss']){
    const v=rows(result).find(x=>x.key==='us-gaap:'+tag)?.values?.find(x=>x.accession===report.coverage.filing?.accession&&x.period?.end==='2026-10-25'&&(tag==='Assets'?x.period.start==null:x.period.start==='2026-07-27'))
    if(v?.unit?.currency==='USD'&&v.unit.kind==='currency'&&!v.unit.per&&num(v.unit.multiplier)>0&&num(v.value)!==null)out.facts[tag]=v.value*v.unit.multiplier
   }
   out.accession=report.coverage.filing?.accession
   out.status=Object.keys(out.facts).length===3?'complete':'partial'
 }catch{out.status='stopped'}
 await store.put(prefix+'result',JSON.stringify(out))
 return out
}
