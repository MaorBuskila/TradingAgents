// Free public macro feeds. A collection timestamp is not a historical release timestamp.
const DAY=86400000, LIMIT=524288
const treasury='https://home.treasury.gov/resource-center/data-chart-center/interest-rates/pages/xml?data=daily_treasury_yield_curve&field_tdr_date_value_month='
const fed='https://www.federalreserve.gov/feeds/press_monetary.xml'
const fred='https://fred.stlouisfed.org/graph/fredgraph.csv?id=CPIAUCNS'
const cpi='https://api.bls.gov/publicAPI/v1/timeseries/data/CUUR0000SA0'
const iso=n=>new Date(n).toISOString()
const month=n=>iso(n).slice(0,7).replace('-','')
const round=n=>Math.round(n*100)/100

async function load(id,url,fetchImpl,parse){
  const ctrl=new AbortController(),timer=setTimeout(()=>ctrl.abort(),5500)
  const source={id,url,status:'unavailable'}
  let reader
  try {
    const res=await fetchImpl(url,{signal:ctrl.signal,redirect:'error',headers:{Accept:'application/json, application/xml, application/rss+xml, */*'}})
    if(!res.ok)return {source:{...source,status:'http_'+res.status}}
    if(Number(res.headers.get('content-length'))>LIMIT)throw Error()
    reader=res.body.getReader()
    const decoder=new TextDecoder()
    let bytes=0,body=''
    while(true){
      const {value,done}=await reader.read()
      if(done)break
      bytes+=value.length
      if(bytes>LIMIT)throw Error()
      body+=decoder.decode(value,{stream:true})
    }
    const data=parse(body+decoder.decode())
    source.status=data&&(!Array.isArray(data)||data.length)?'ok':'missing'
    return {source,data}
  }catch{return {source}}
  finally{clearTimeout(timer);reader?.cancel().catch(()=>{})}
}
function field(block,key){
  return (new RegExp('<'+key+'(?:\\s[^>]*)?>([^<]*)</'+key+'>','i').exec(block)?.[1]??'').trim()
}
function ratesFrom(xml,now){
  const result=[]
  for(const [block] of xml.matchAll(/<entry\b[^>]*>[\s\S]*?<\/entry>/gi)){
    const date=field(block,'d:NEW_DATE').slice(0,10)
    const t=Date.parse(date)
    if(!Number.isFinite(t)||iso(t).slice(0,10)!==date||t>now||now-t>12*DAY)continue
    const values=['d:BC_2YEAR','d:BC_10YEAR'].map(k=>field(block,k))
    if(!values.every(v=>/^-?\d{1,2}(?:\.\d+)?$/.test(v)))continue
    const [twoYear,tenYear]=values.map(Number)
    result.push({date,twoYear,tenYear,spreadBps:Math.round((tenYear-twoYear)*100)})
  }
  return result
}
function releases(xml,now){
  const out=new Map()
  for(const [block] of xml.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g,'$1').matchAll(/<item\b[^>]*>[\s\S]*?<\/item>/gi)){
    const time=Date.parse(field(block,'pubDate'))
    if(!(time<=now&&now-time<=45*DAY))continue
    const url=field(block,'link')
    const title=field(block,'title').replaceAll('&amp;','&').replace(/\s+/g,' ').slice(0,240)
    if(!title||!/^https:\/\/(?:www\.)?federalreserve\.gov\/newsevents\/pressreleases\/[a-z0-9_.-]+$/i.test(url))continue
    out.set(url,{title,url,publishedAt:iso(time)})
  }
  return [...out.values()].sort((a,b)=>b.publishedAt.localeCompare(a.publishedAt)).slice(0,3)
}
function inflationFrom(raw,now){
  const payload=JSON.parse(raw)
  if(payload.status!=='REQUEST_SUCCEEDED')return null
  const rows=payload.Results?.series?.find(s=>s.seriesID==='CUUR0000SA0')?.data??[]
  return yearOverYear(rows,now,'bls','CUUR0000SA0')
}
// FRED's CPIAUCNS republishes the same monthly, unadjusted CPI-U index.
// Never mix current and prior-year observations from separate responses.
function fredFrom(raw,now){
  const [header,...lines]=raw.trim().split(/\r?\n/)
  if(!/^(observation_date|DATE),CPIAUCNS$/i.test(header))return null
  const rows=[]
  for(const line of lines){
    const match=/^(\d{4})-(\d\d)-01,(\d+(?:\.\d+)?)$/.exec(line)
    if(match)rows.push({year:match[1],period:'M'+match[2],value:match[3]})
  }
  return yearOverYear(rows,now,'fred','CPIAUCNS')
}
function yearOverYear(rows,now,source,series){
  const values=new Map()
  for(const r of rows){
    if(!/^\d{4}$/.test(r.year)||!/^M(0[1-9]|1[0-2])$/.test(r.period)||!(Number(r.value)>0&&Number.isFinite(Number(r.value))))continue
    const t=Date.UTC(+r.year,+r.period.slice(1)-1,1)
    if(month(t)<month(now))values.set(t,+r.value)
  }
  const t=Math.max(...values.keys())
  if(!(now-t<100*DAY))return null
  const d=new Date(t),prior=values.get(Date.UTC(d.getUTCFullYear()-1,d.getUTCMonth(),1))
  return prior?{source,series,period:iso(t).slice(0,7),yoyPct:round(100*(values.get(t)/prior-1))}:null
}

export async function macro(rows,now=Date.now(),fetchImpl=fetch){
  const months=[...new Set([month(now),month(now-12*DAY)])]
  const [policy,prices,...curve]=await Promise.all([
    load('fed',fed,fetchImpl,x=>releases(x,now)),
    load('bls',cpi,fetchImpl,x=>inflationFrom(x,now)),
    ...months.map(m=>load('treasury',treasury+m,fetchImpl,x=>ratesFrom(x,now)))
  ])
  const obs=curve.flatMap(x=>x.data??[]).sort((a,b)=>b.date.localeCompare(a.date))
  const latest=obs[0],prev=obs.find(r=>r.date<latest.date)
  const rates=latest&&now-Date.parse(latest.date)<6*DAY?
    {...latest,previousDate:prev?.date??null,change10yBps:prev?Math.round((latest.tenYear-prev.tenYear)*100):null}:null
  const fallback=prices.data?null:await load('fred',fred,fetchImpl,x=>fredFrom(x,now))
  const announcements=policy.data??[],inflation=prices.data??fallback?.data??null
  const valid=rows.filter(r=>r?.symbol&&Number.isFinite(r.close)&&Number.isFinite(r.ma50)&&r.ma50>0&&r.close>0)
  const total=valid.length,above=valid.filter(r=>r.close>r.ma50).length
  const breadth={total,above,abovePct:total?round(100*above/total):null}
  // Uncalibrated watchlist stress heuristic. No score on partial data.
  // Maximum rate contribution +/-20 points at +/-20 basis points.
  const complete=total===50&&new Set(valid.map(r=>r.symbol)).size===50&&rates?.change10yBps!=null
  const riskScore=complete?Math.round(50+0.6*(50-breadth.abovePct)+Math.max(-20,Math.min(20,rates.change10yBps))):null
  const regime=riskScore===null?'unknown':riskScore>=65?'risk-off':riskScore<=35?'risk-on':'mixed'
  const label={'risk-off':'לחץ מוגבר','risk-on':'נטייה לסיכון',mixed:'מגמה מעורבת',unknown:'אין מספיק מידע לסיווג'}[regime]
  const summary=[label,total?above+' מתוך '+total+' מניות במעקב מעל ממוצע 50 הימים':null,
    rates?'תשואת אג״ח ארה״ב ל־10 שנים '+rates.tenYear+'% ('+rates.date+')':'חסרות תשואות עדכניות',
    inflation?'שינוי שנתי במדד המחירים בארה״ב '+inflation.yoyPct+'% ('+inflation.period+')':null,
    announcements.length?'הודעת הפד האחרונה בפיד מ־'+announcements[0].publishedAt.slice(0,10):null].filter(Boolean).join(' · ')
  return {regime,summary,riskScore,breadth,rates,announcements,inflation,asOf:iso(now),
    method:'watchlist-SMA50-and-change10y-v1',sources:[policy,prices,...curve,fallback].filter(Boolean).map(r=>r.source)}
}
