'use client'

import {useEffect,useState} from 'react'
import {channelSummary,freshness,timestamp,validCoverage} from './researchFreshness'

type Headline={title:string,publishedAt:string,publisher:string,url:string}
type Fact={unit:string,value:number,basis:string}
type Filing={form:string,url:string,periodEnd:string,filed:string}
type Channel={id:string,status:string,authors?:number,count:number}
type Community<T>={status:string,observedAt:string,url:string,day?:string,item:T|null}
type Snapshot={
  symbol:string
  eligible:string[]
  report:null|{
    symbol?:string,asOf:string,captured:string
    news:{asOf?:string,basis?:string,liveCount?:number,unique7d:number,channels7d:number,families48h:number,items:Headline[],sources:Channel[]}
    filings:{reviewedAt?:string,method?:string,asOf:string,filing:Filing|null,facts:Record<string,Fact>}
    social:{asOf?:string,score:number|null,authors:number,qualifyingPlatforms:number,count:number,sources:Channel[]}
    tone?:{score:number|null,classified:number,families:number,positive:number,negative:number}
    community?:{
      tradestie?:Community<{comments:number,polarity:number,sentiment:string}>
      apewisdom?:Community<{rank:number,mentions:number,upvotes:number}>
    }
  }
}
type Report=NonNullable<Snapshot['report']>
type Coverage={ready:{news:number,social:number,filings:number},checked:number,total:number}
const d=new Intl.DateTimeFormat('he-IL',{timeZone:'Asia/Jerusalem',day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23'})
const numbers=new Intl.NumberFormat('en-US',{maximumFractionDigits:2})
const signed=new Intl.NumberFormat('en-US',{maximumFractionDigits:3,signDisplay:'exceptZero'})
const fmt=(x?:number|null)=>typeof x==='number'&&Number.isFinite(x)?numbers.format(x):'—'
const score=(x?:number|null)=>typeof x==='number'&&Number.isFinite(x)&&Math.abs(x)<=1?signed.format(x):null
const stamp=(s?:string)=>s&&Number.isFinite(timestamp(s))?d.format(timestamp(s)):'—'
const date=(s?:string)=>s&&/^\d{4}-\d{2}-\d{2}$/.test(s)?s.split('-').reverse().join('.'):'—'
function safeLink(s:string,sec=false){
  try{
    const u=new URL(s)
    if(u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&
       (!sec||u.hostname==='www.sec.gov'||u.hostname==='sec.gov'))return u.href
  }catch{}
  return undefined
}
function Badge({ok,source,asOf,reviewedAt}:{ok:boolean,source:'news'|'social'|'filings',asOf?:string,reviewedAt?:string}){
  const [now,setNow]=useState(Date.now)
  useEffect(()=>{
    const id=window.setInterval(()=>setNow(Date.now()),60000)
    return ()=>window.clearInterval(id)
  },[])
  const {hours,state}=freshness(asOf,now,source,reviewedAt)
  const available=ok&&state==='within'
  return <>
    <span className={available?'r13-yes':'r13-no'}>{available?'זמין לסוכן':state==='expired'?'חלון העדכניות חלף':state==='unknown'?'מועד המקור לא מאומת':'חסר מידע לסוכן'}</span>
    <small className="r13-freshness" style={{flexBasis:'100%'}}>
      {state!=='unknown'&&<>נכון ל־<bdi dir="ltr">{stamp(asOf)}</bdi> · </>}
      חלון עדכניות של {hours===168?'7 ימים':hours+' שעות'}
    </small>
  </>
}
function Sources({feeds,social=false}:{feeds:Channel[],social?:boolean}){
  const names:Record<string,string>={alpaca:'Alpaca',google:'Google News',yahoo:'Yahoo Finance',
    bluesky:'Bluesky',mastodon:'Mastodon',hackernews:'Hacker News',stocktwits:'Stocktwits',tradingview:'TradingView'}
  const summary=channelSummary(feeds)
  if(!summary)return <p className="r13-source-summary">לא התקבל פירוט מקורות.</p>
  return <details><summary className="r13-source-summary">מקורות שהשיבו בהצלחה · <bdi dir="ltr">{summary.ok} / {summary.total}</bdi></summary>
    <ul>{feeds.map(s=><li className="r13-line" key={s.id}>
      <bdi>{names[s.id]??s.id}</bdi>
      <span>{s.status==='ok'?(social?fmt(s.authors)+' כותבים':fmt(s.count)+' לפני איחוד'):
        s.status==='partial'?'מידע חלקי':s.status==='empty'?'ללא תוצאות':s.status.startsWith('skipped_')?'המקור הושהה לאחר שגיאות':['throttled','http_429'].includes(s.status)?'מגבלת בקשות':['denied','http_403','http_401'].includes(s.status)?'הגישה נדחתה':'לא זמין'}</span>
    </li>)}</ul>
  </details>
}
function Headlines({report:r,ok}:{report:Report,ok:boolean}){
  const news=r.news,t=r.tone
  const items=news.items.filter(it=>it&&safeLink(it.url)).slice(0,4)
  return <article>
    <div className="r13-line"><h3>חדשות</h3><Badge ok={ok} source="news" asOf={news.asOf??r.asOf}/></div>
    <p><strong>{fmt(news.unique7d)}</strong> כותרות ייחודיות במדגם השבועי</p>
    <p>{fmt(news.channels7d)} ערוצי איסוף בשבוע · {fmt(news.families48h)} קבוצות מפרסמים ב־48 שעות</p>
    {news.basis==='live_and_archive_sample'&&<p>המדגם כולל כותרות מהארכיון. באיסוף הנוכחי התקבלו {fmt(news.liveCount)} כותרות.</p>}
    {!!items.length&&<ul className="r13-news">{items.map((it,i)=><li key={i}>
      <a href={safeLink(it.url)} dir="auto" rel="noreferrer noopener" target="_blank">{it.title}</a>
      <small><bdi>{it.publisher}</bdi> · <bdi dir="ltr">{stamp(it.publishedAt)}</bdi></small>
    </li>)}</ul>}
    {t&&<div className="r13-note">
      <b>כיוון הכותרות · 48 שעות</b>
      <p>{score(t.score)===null?'אין מספיק כותרות לציון':<>ציון <bdi dir="ltr">{score(t.score)}</bdi></>} · {fmt(t.positive)} חיוביות ו־{fmt(t.negative)} שליליות</p>
      <p>נדרשות שלוש כותרות עם כיוון ברור משתי קבוצות מפרסמים לפחות במדגם שנשמר.</p>
    </div>}
    <Sources feeds={news.sources}/>
  </article>
}
const periods:Record<string,string>={quarter:'רבעון',fiscal_year:'שנת כספים',year_to_date:'מתחילת שנת הכספים',instant:'בסוף התקופה'}
const labels:Record<string,string>={revenue:'הכנסות',netInterestIncome:'הכנסות ריבית נטו',netIncome:'רווח נקי',
  consolidatedProfit:'רווח מאוחד',assets:'נכסים',operatingCashFlow:'תזרים מפעילות שוטפת'}
function Financials({data:f,ok}:{data:Report['filings'],ok:boolean}){
  const filing=f.filing
  const rows=Object.keys(labels).filter(key=>f.facts[key]?.unit==='USD'&&Number.isFinite(f.facts[key].value))
  const href=filing?safeLink(filing.url,true):undefined
  return <article>
    <div className="r13-line"><h3>דוחות כספיים</h3><Badge ok={ok} source="filings" asOf={f.asOf} reviewedAt={f.reviewedAt}/></div>
    {filing?<><p><strong><bdi>{filing.form}</bdi></strong> · תקופה עד <bdi>{date(filing.periodEnd)}</bdi></p>
      <p>הוגש ב־<bdi>{date(filing.filed)}</bdi>{href&&<> · <a href={href} target="_blank" rel="noopener noreferrer">לדוח ב־SEC</a></>}</p>
    </>:<p>אין דוח מאומת למניה במועד הזה.</p>}
    {rows.length>0&&<><h4>מיליוני דולרים</h4>
      <dl>{rows.map(k=><div className="r13-line" key={k}>
        <dt>{labels[k]}<small>{periods[f.facts[k].basis]??'תקופה לא ידועה'}</small></dt>
        <dd><bdi dir="ltr">{fmt(f.facts[k].value/1e6)}</bdi></dd>
      </div>)}</dl></>}
    {f.method&&<div className="r13-note">
      <b>{f.method.startsWith('sec_archive')?'ארכיון דיווחי SEC':f.method==='sec_document_review'?'בדיקה ישירה של מסמך SEC':'נתוני SEC'}</b>
      {f.reviewedAt&&<p>נבדק ב־<bdi dir="ltr">{stamp(f.reviewedAt)}</bdi>.</p>}
    </div>}
  </article>
}
function CommunityView({community:c}:{community:Report['community']}){
  const a=c?.apewisdom,t=c?.tradestie
  if(!a&&!t)return null
  const direction=t?.item?.sentiment
  const label=direction==='Bullish'?'חיובי':direction==='Bearish'?'שלילי':direction==='Neutral'?'ניטרלי':'לא ידוע'
  const gap=(status:string)=>['ok','partial','empty'].includes(status)?'המניה אינה מופיעה במדגם.':'המקור אינו זמין.'
  return <div className="r13-note">
    <b>שיח ב־Reddit · מדגם נפרד</b>
    <p>שני האתרים עשויים לספור אותן תגובות. זהות הכותבים וזמני הפרסום לא אומתו. הנתונים מחוץ לציון הסנטימנט.</p>
    {t&&<div><a href="https://tradestie.com/" rel="noopener noreferrer" target="_blank">Tradestie</a>
      <p>{t.item?<>{fmt(t.item.comments)} תגובות · סיווג הספק {label} <bdi dir="ltr">({score(t.item.polarity)??'—'})</bdi></>:gap(t.status)}</p>
      <small>נדגם ב־<bdi dir="ltr">{stamp(t.observedAt)}</bdi></small>
    </div>}
    {a&&<div><a href="https://apewisdom.io/" rel="noopener noreferrer" target="_blank">ApeWisdom</a>
      <p>{a.item?<>{fmt(a.item.mentions)} אזכורים · מקום {fmt(a.item.rank)} · {fmt(a.item.upvotes)} הצבעות</>:gap(a.status)}</p>
      <small>נדגם ב־<bdi dir="ltr">{stamp(a.observedAt)}</bdi></small>
    </div>}
  </div>
}
function Social({report:r,ok}:{report:Report,ok:boolean}){
  const s=r.social,v=ok&&s.qualifyingPlatforms>=2?score(s.score):null
  return <article>
    <div className="r13-line"><h3>סנטימנט ציבורי</h3><Badge ok={ok&&v!==null} source="social" asOf={s.asOf??r.asOf}/></div>
    <p><strong>{v===null?'אין ציון מאומת':<bdi dir="ltr">{v}</bdi>}</strong> · 24 שעות</p>
    <p>{fmt(s.qualifyingPlatforms)} פלטפורמות עמדו בסף. נדרשות לפחות שתיים, עם חמישה כותבים שונים שהביעו עמדה מפורשת בכל אחת.</p>
    <Sources feeds={s.sources} social/>
    <CommunityView community={r.community}/>
  </article>
}
function CoverageLine(){
  const [data,setData]=useState<Coverage|null|undefined>(undefined)
  useEffect(()=>{
    const ctl=new AbortController()
    let active=true
    const timer=window.setTimeout(()=>ctl.abort(),20000)
    fetch('/api/research13',{cache:'no-store',signal:ctl.signal}).then(async r=>{
      if(!r.ok)throw Error()
      const x:Coverage=await r.json()
      if(active)setData(validCoverage(x)?x:null)
    }).catch(()=>{if(active)setData(null)}).finally(()=>clearTimeout(timer))
    return ()=>{active=false;clearTimeout(timer);ctl.abort()}
  },[])
  if(!data)return <div className="r13-coverage" role="status">{data===null?'נתוני הכיסוי של הרשימה אינם זמינים.':'טוען את נתוני הכיסוי…'}</div>
  const {ready,total,checked}=data
  return <div className="r13-coverage"><b>כיסוי הרשימה בדגימות השמורות</b>
    <span>נבדקו <bdi dir="ltr">{checked} / {total}</bdi></span>
    <span>חדשות <b>{ready.news}</b></span><span>דוחות כספיים <b>{ready.filings}</b></span><span>סנטימנט <b>{ready.social}</b></span>
  </div>
}
export default function Research13({symbol}:{symbol:string}){
  const [snapshot,setSnapshot]=useState<Snapshot|null>(null)
  const [failed,setFailed]=useState(false)
  const [attempt,setAttempt]=useState(0)
  useEffect(()=>{
    const ctl=new AbortController()
    let current=true
    setFailed(false)
    setSnapshot(null)
    const timer=window.setTimeout(()=>ctl.abort(),20000)
    fetch('/api/research13?symbol='+encodeURIComponent(symbol),{cache:'no-store',signal:ctl.signal}).then(async r=>{
      if(!r.ok)throw Error()
      const x:Snapshot=await r.json()
      if(x.symbol!==symbol||!Array.isArray(x.eligible)||x.report===undefined)throw Error()
      if(x.report){
        if(x.report.symbol&&x.report.symbol!==symbol)throw Error()
        for(const section of [x.report.news,x.report.social,x.report.filings]){
          if(section&&'symbol' in section&&section.symbol!==symbol)throw Error()
        }
        for(const feeds of [x.report.news?.sources,x.report.social?.sources]){
          if(feeds!=null&&(!Array.isArray(feeds)||feeds.some(s=>typeof s?.id!=='string'||typeof s.status!=='string')))throw Error()
        }
      }
      if(current)setSnapshot(x)
    }).catch(()=>{if(current)setFailed(true)}).finally(()=>clearTimeout(timer))
    return ()=>{current=false;clearTimeout(timer);ctl.abort()}
  },[symbol,attempt])
  const selected=snapshot?.symbol===symbol?snapshot:null
  const r=selected?.report
  const eligible=selected?.eligible??[]
  return <section dir="rtl" className="r13" aria-label={'מקורות מחקר עבור '+symbol} aria-busy={!failed&&!selected}>
    <div className="r13-head">
      <h2>מקורות מחקר · <bdi>{symbol}</bdi> <small>v23.13</small></h2>
      {r&&<span>תחילת איסוף <bdi dir="ltr">{stamp(r.asOf)}</bdi> · סיום <bdi dir="ltr">{stamp(r.captured)}</bdi> · שעון ישראל</span>}
    </div>
    {r?<div className="r13-grid" key={symbol}>
      {Array.isArray(r.news?.items)?<Headlines report={r} ok={eligible.includes('news')}/>:<article><h3>חדשות</h3><p>מדגם החדשות אינו זמין.</p></article>}
      {r.filings?.facts?<Financials data={r.filings} ok={eligible.includes('fundamentals')}/>:<article><h3>דוחות כספיים</h3><p>נתוני הדוחות אינם זמינים.</p></article>}
      {r.social&&typeof r.social.qualifyingPlatforms==='number'?<Social report={r} ok={eligible.includes('social')}/>:<article><h3>סנטימנט ציבורי</h3><p>נתוני השיח אינם זמינים.</p></article>}
    </div>:<div className="r13-state" role="status">
      {failed?'טעינת נתוני המחקר נכשלה.':selected?'טרם נשמרה בדיקת מקורות למניה זו.':'טוען את נתוני המחקר…'}
      {(failed||selected)&&<button className="ta-save" type="button" onClick={()=>setAttempt(v=>v+1)}>טעינה מחדש</button>}
    </div>}
    <CoverageLine key={attempt}/>
  </section>
}
