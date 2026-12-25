'use client'

import {useEffect,useState} from 'react'

type Feed={id:string,status:string}
type Row={
  reasons?:string[],score?:number,attention?:{summary:string},stories?:{title:string,url:string,source:string,related:boolean,afterClose:boolean}[],
  symbol:string, close:number, prevClose:number, pct:number, rsi:number, ma50:number, atr:number,
  volRatio:number, cross:'up'|'down'|null, material:boolean, priority:'risk'|'thesis'|'watch',
  why:string, trigger:string
}
type Review={
  rating?:string,symbol:string, note:string,supported:number,links:{label:string,url:string}[], summary:string, counter:string, trigger:string, observedAt:string,
  reports:{id:string,label:string,body:string}[]
}
type Comparison={
  technical:string[], enriched:string[], changed:boolean,
  without:{news:string|null,macro:string|null,social:string|null}
}
function RankingComparison({data:c}:{data:Comparison}){
  const list=(symbols:string[])=>symbols.length?<bdi dir="ltr">{symbols.join(' · ')}</bdi>:'אין מועמדת'
  return <details>
    <summary>{c.changed?'הדירוג המשולב שינה את הבחירה':c.enriched.length?'שני הדירוגים בחרו באותה מניה':'בשני הדירוגים לא נמצאה מועמדת'}</summary>
    <p>טכני בלבד · {list(c.technical)}<br/>דירוג משולב · {list(c.enriched)}</p>
    <strong>מי הייתה נבחרת בלי כל מקור?</strong>
    <p>ללא חדשות · <bdi>{c.without.news??'אין מועמדת'}</bdi><br/>
       ללא מאקרו · <bdi>{c.without.macro??'אין מועמדת'}</bdi><br/>
       ללא נתוני שיח · <bdi>{c.without.social??'אין מועמדת'}</bdi></p>
    <small>כל בדיקה מסירה מקור אחד מאותם נתונים. ההשוואה בוחנת את הבחירה בלבד. ביצועי המניות טרם נמדדו.</small>
  </details>
}
type Brief={
  context?:{comparison?:Comparison,postCoverage?:{count:number,platforms:number,status:string,partial:boolean},asOf:string,macro:{summary?:string,sources:Feed[]},newsSources:Feed[],socialSources:Feed[],eligible:number,newsCovered:number,attentionCovered:number},
  day:string, previous:string, total:number, covered:number, missing:string[], rows:Row[], top:Row[],
  archiveDay?:string,archived?:boolean, selected:string|null, gate:'Wait', trading_approved:false, analysis:Review|null
}
const money=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'})
const change=new Intl.NumberFormat('en-US',{signDisplay:'exceptZero',minimumFractionDigits:2,maximumFractionDigits:2})
const local=new Intl.DateTimeFormat('he-IL',{timeZone:'Asia/Jerusalem',day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23'})
const date=(v:string)=>v.split('-').reverse().join('.')
const validDate=(v:string)=>/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))
const label={risk:'סיכון בהחזקה',thesis:'בדיקת תזה',watch:'מעקב'}
type PickSymbol=(symbol:string)=>void

function checked(b:Brief){
  if(!b||b.total!==50||b.gate!=='Wait'||b.trading_approved!==false||
    !Array.isArray(b.rows)||!Array.isArray(b.top)||!Array.isArray(b.missing)||
    b.covered!==b.rows.length||b.covered+b.missing.length!==b.total||
    (b.covered>0&&(!validDate(b.day)||!validDate(b.previous)||b.day<=b.previous)))return false
  const symbols=[...b.rows.map(r=>r.symbol),...b.missing]
  return new Set(symbols).size===b.total&&symbols.every(s=>/^[A-Z]{1,5}$/.test(s))&&
    [...b.rows,...b.top].every(r=>[r.close,r.prevClose,r.pct].every(Number.isFinite))&&
    b.top.every(r=>b.rows.some(row=>row.symbol===r.symbol&&row.pct===r.pct&&row.close===r.close&&(row.material||!!(b.context&&r.reasons?.length))))&&
    (b.selected??null)===(b.top[0]?.symbol??null)
}
function Move({pct}:{pct:number}){
  return <bdi dir="ltr" className={pct>0?'m14-up':pct<0?'m14-down':''}>{change.format(pct)}%</bdi>
}
function Pick({symbol,onPick}:{symbol:string,onPick:PickSymbol}){
  return <button type="button" className="m14-pick" aria-label={'הצגת הגרף והמחקר של '+symbol} onClick={()=>onPick(symbol)}>
    <bdi>{symbol}</bdi>
  </button>
}
function ReviewPanel({a,onPick}:{a:Review,onPick:PickSymbol}){
  return <div className="m14-review">
    <div className="m14-line">
      <h3><bdi>{a.symbol}</bdi> · {a.rating?`דירוג בסימולציה · ${a.rating}`:"המתנה (Wait)"}</h3>
      <span>{a.reports.length} דוחות מחקר</span>
    </div>
    <p>{a.summary}</p>
    {a.rating&&<p>{a.note}</p>}
    <button type="button" className="ta-save m14-full" onClick={()=>onPick(a.symbol)}>מחקר המניה ודוח הסוכנים המלא</button>
  </div>
}
function AllRows({b,onPick}:{b:Brief,onPick:PickSymbol}){
  const [search,setSearch]=useState('')
  const matches=(s:string)=>s.includes(search.trim().toUpperCase())
  const rows=b.rows.filter(r=>matches(r.symbol))
  const missing=b.missing.filter(matches)
  return <details className="m14-all">
    <summary>כל {b.total} המניות · מחירי סגירה בדולר</summary>
    <div className="m14-line">
      <input type="search" dir="ltr" placeholder="MSFT" aria-label="סינון לפי סימול" value={search} onChange={e=>setSearch(e.target.value)}/>
      <span role="status">{rows.length+missing.length===1?'תוצאה אחת':(rows.length+missing.length)+' תוצאות'} · בחירת סימול תפתח את המחקר והגרף</span>
    </div>
    {rows.length+missing.length>0&&<div className="m14-scroll" role="region" tabIndex={0} aria-label="תוצאות לפי סימול">
      <table aria-label="השוואת מחירי סגירה">
        <thead><tr><th scope="col">מניה</th><th scope="col">סגירה</th><th scope="col">קודמת</th><th scope="col">שינוי</th></tr></thead>
        <tbody>
          {rows.map(r=><tr key={r.symbol}>
            <th scope="row"><Pick symbol={r.symbol} onPick={onPick}/></th>
            <td><bdi dir="ltr">{money.format(r.close)}</bdi></td>
            <td><bdi dir="ltr">{money.format(r.prevClose)}</bdi></td>
            <td><Move pct={r.pct}/></td>
          </tr>)}
          {missing.map(s=><tr key={s}><th scope="row"><Pick symbol={s} onPick={onPick}/></th><td colSpan={3}>חסרים נתונים להשוואה</td></tr>)}
        </tbody>
      </table>
    </div>}
  </details>
}
export default function Morning14({onPick}:{onPick:PickSymbol}){
  const [b,setBrief]=useState<Brief|null>(null)
  const [failed,setFailed]=useState(false)
  const [attempt,retry]=useState(0)
  useEffect(()=>{
    let active=true
    const controller=new AbortController()
    const timeout=window.setTimeout(()=>controller.abort(),30000)
    const archive=new URLSearchParams(window.location.search).get('brief')
    fetch('/api/morning14'+(archive!==null?'?day='+encodeURIComponent(archive):''),{cache:'no-store',signal:controller.signal})
      .then(async r=>{
        if(!r.ok)throw Error()
        const data:Brief=await r.json()
        if(!checked(data)||(archive!==null&&(!data.archived||data.day!==archive)))throw Error()
        if(active)setBrief(data)
      }).catch(()=>{if(active)setFailed(true)}).finally(()=>window.clearTimeout(timeout))
    return ()=>{active=false;controller.abort();window.clearTimeout(timeout)}
  },[attempt])
  if(!b)return <section className="m14 m14-state" dir="rtl" aria-busy={!failed}>
    <span role="status">{failed?'תדריך הבוקר אינו זמין כרגע. אין מספיק מידע לקבוע אם השוק היה שקט.':'מכין את תדריך הבוקר…'}</span>
    {failed&&<button type="button" className="ta-save" onClick={()=>{setFailed(false);retry(v=>v+1)}}>ניסיון נוסף</button>}
  </section>
  const a=b.analysis
  const review=a&&a.symbol===b.selected&&Array.isArray(a.reports)&&Number.isFinite(Date.parse(a.observedAt))?a:null
  return <section dir="rtl" className="m14" aria-labelledby="m14-title">
    <div className="m14-banner">
      <div>
        <div className="m14-tag">{b.archived?'תדריך שמור':'דקה לקריאה'}　/　<bdi>v23.20</bdi></div>
        <h1 id="m14-title">תדריך הבוקר</h1>
        {validDate(b.day)&&validDate(b.previous)&&<div>סגירת <time dateTime={b.day}>{date(b.day)}</time> מול <time dateTime={b.previous}>{date(b.previous)}</time></div>}
      </div>
      <div className="m14-count"><bdi dir="ltr">{b.covered} <span>/ {b.total}</span></bdi>מניות נבדקו</div>
    </div>
    <div className="m14-meta">
      <span><bdi>Alpaca SIP</bdi> · מחירי סגירה ללא התאמות</span>
      <span>מחקר בלבד · <bdi>{b.gate}</bdi></span>
    </div>
    {b.covered>0&&<div className="m14-breadth"><span>{b.rows.filter(r=>r.pct>0).length} עלו</span><span>{b.rows.filter(r=>r.pct<0).length} ירדו</span><span>{b.rows.filter(r=>r.pct===0).length} ללא שינוי</span><b>{b.context?.eligible??b.rows.filter(r=>r.material).length} עברו את הסף</b></div>}
    {b.context&&<div className="m14-context">
      <strong>מצב השוק</strong><p>{b.context.macro.summary||'אין מספיק נתוני מאקרו.'}</p>
      {b.context.comparison&&<RankingComparison data={b.context.comparison}/>}
      <details><summary>מקורות ועדכניות · {local.format(Date.parse(b.context.asOf))}</summary>
        <p>אירועים נמצאו עבור {b.context.newsCovered} מניות · נתוני עניין עבור {b.context.attentionCovered} מניות</p>
        {b.context.postCoverage&&<p>שיח ציבורי על <bdi>{b.selected}</bdi> · {b.context.postCoverage.status==='unavailable'?'המקורות לא היו זמינים':b.context.postCoverage.count?b.context.postCoverage.count+' תגובות מ־'+b.context.postCoverage.platforms+' מקורות':'לא נמצאו תגובות מתאימות במקורות הזמינים'}{b.context.postCoverage.partial?' · כיסוי חלקי':''}</p>}
        {[...b.context.newsSources,...b.context.macro.sources,...b.context.socialSources].map((f,i)=><span key={i}><bdi>{f.id} · {f.status}</bdi>　</span>)}
      </details>
    </div>}
    {b.covered===0?<div className="m14-note">אין מספיק נתונים להשוואה בין הסגירות.</div>:<>
      {b.missing.length>0&&<div className="m14-note">נתונים חסרים או ממתינים לבדיקה עבור <bdi>{b.missing.join(', ')}</bdi>.</div>}
      {b.top.length===0?<div className="m14-note">{b.context?'לפי המקורות הזמינים, ':''}אף אחת מהמניות שנבדקו לא עברה את סף המחקר. אין מקרה להעמקה.</div>:
      <div className="m14-cards">
        {b.top.slice(0,3).map(r=><article key={r.symbol}>
          <div className="m14-line"><Pick symbol={r.symbol} onPick={onPick}/><strong><Move pct={r.pct}/></strong></div>
          <div className="m14-prices">{label[r.priority]} · <bdi dir="ltr">{money.format(r.prevClose)} → {money.format(r.close)}</bdi></div>
          {r.reasons&&<p><strong>{r.reasons.join(' · ')}</strong></p>}
          {r.stories?.slice(0,1).map(x=><p key={x.url}><bdi>{x.source}</bdi> · {x.afterClose?'אחרי הסגירה':'עד הסגירה'}{x.related?' · חברה קשורה':''}<br/>
            {/^https:\/\//.test(x.url)?<a href={x.url} target="_blank" rel="noreferrer"><bdi>{x.title}</bdi></a>:<bdi>{x.title}</bdi>}</p>)}
          {r.attention&&<p>{r.attention.summary}</p>}
          <p>{r.why}</p>
          <p><strong>לבדיקה</strong> · {r.trigger}</p>
        </article>)}
      </div>}
      {review?<ReviewPanel a={review} onPick={onPick}/>:b.selected&&<div className="m14-note">נבחרה להעמקה <bdi>{b.selected}</bdi>. טרם התקבל סיכום מחקר תואם לסגירה זו.</div>}
      <div className="m14-context">
        <span>רשימת מעקב · שינוי במחיר לבדו אינו מעיד על שינוי בתזה.</span>
        <details><summary>איך נבחרו המניות?</summary>
          <p>שינוי של 3% לפחות בסגירה, או שינוי של 1.5% לפחות עם חציית ממוצע 50 יום או מחזור של פי 1.5 לפחות מממוצע 20 הימים הקודמים.  {b.context?'אירוע מהותי, זינוק באזכורים, ירידה בלחץ שוק או השפעה ענפית עשויים להוסיף מועמדות. הדירוג משקלל את האות החזק ביותר ותמיכה מאותות נוספים.':'הדירוג לפי גודל השינוי לשני הכיוונים.'} אין נתוני החזקות מאומתים בסריקה זו.</p>
          <p>המחירים מגיעים מספק אחד. הסריקה מיועדת לבחירת נושא למחקר בלבד. הסימולציות בדוחות אינן הוראות מסחר.</p>
        </details>
      </div>
    </>}
    <div className="m14-history">{b.archived?<a href="/">חזרה לסריקה העדכנית</a>:b.archiveDay&&<a href={"/?brief="+b.archiveDay}>התדריך הקודם · {date(b.archiveDay)}</a>}</div>
    <AllRows b={b} onPick={onPick}/>
  </section>
}
