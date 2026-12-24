'use client'

import {useEffect,useState} from 'react'

type Row={
  symbol:string, close:number, prevClose:number, pct:number, rsi:number, ma50:number, atr:number,
  volRatio:number, cross:'up'|'down'|null, material:boolean, priority:'risk'|'thesis'|'watch',
  why:string, trigger:string
}
type Review={
  symbol:string, note:string,supported:number,links:{label:string,url:string}[], summary:string, counter:string, trigger:string, observedAt:string,
  reports:{id:string,label:string,body:string}[]
}
type Brief={
  day:string, previous:string, total:number, covered:number, missing:string[], rows:Row[], top:Row[],
  archived?:boolean, selected:string|null, gate:'Wait', trading_approved:false, analysis:Review|null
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
    b.top.every(r=>b.rows.some(row=>row.symbol===r.symbol&&row.pct===r.pct&&row.close===r.close&&row.material))&&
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
function ReviewPanel({a}:{a:Review}){
  return <div className="m14-review">
    <div className="m14-line">
      <h3>סיכום מנהל התיק · <bdi>{a.symbol}</bdi></h3>
      <span>תמונת מידע מ־<time dateTime={a.observedAt} dir="ltr">{local.format(Date.parse(a.observedAt))}</time> שעון ישראל</span>
    </div>
    <p>{a.summary}</p>
    <p><strong>טיעון נגדי</strong> · {a.counter}</p>
    <p><strong>מתי לבדוק שוב</strong> · {a.trigger}</p>
    <details>
      <summary>דוחות הסוכנים ({a.reports.length}) ומקורות</summary>
      <p>{a.note}</p>
      <p>{a.supported} דוחות מפנים לראיות. לסוכן הסנטימנט חסר מדגם מאומת. הדירוגים מוצגים לצורך סימולציה בלבד.</p>
      <p>מחירי סגירה ומדדים E1–E10 · חדשות E11 · דוח כספי E13</p>
      <p className="m14-links">{a.links.map(link=><a key={link.url} href={link.url} target="_blank" rel="noreferrer">{link.label}</a>)}</p>
      {a.reports.map(r=><details key={r.id}>
        <summary>{r.label}</summary><div dir="auto" className="m14-body">{r.body}</div>
      </details>)}
    </details>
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
      <span role="status">{rows.length+missing.length===1?'תוצאה אחת':(rows.length+missing.length)+' תוצאות'} · בחירת סימול תפתח את הגרף</span>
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
          {missing.map(s=><tr key={s}><th scope="row"><bdi>{s}</bdi></th><td colSpan={3}>חסרים נתונים להשוואה</td></tr>)}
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
    fetch('/api/morning14'+(archive?'?day='+encodeURIComponent(archive):''),{cache:'no-store',signal:controller.signal})
      .then(async r=>{
        if(!r.ok)throw Error()
        const data:Brief=await r.json()
        if(!checked(data))throw Error()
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
        <div className="m14-tag">{b.archived?'תדריך שמור':'דקה לקריאה'}　/　<bdi>v23.14</bdi></div>
        <h1 id="m14-title">תדריך הבוקר</h1>
        {validDate(b.day)&&validDate(b.previous)&&<div>סגירת <time dateTime={b.day}>{date(b.day)}</time> מול <time dateTime={b.previous}>{date(b.previous)}</time></div>}
      </div>
      <div className="m14-count"><bdi dir="ltr">{b.covered} <span>/ {b.total}</span></bdi>מניות נבדקו</div>
    </div>
    <div className="m14-meta">
      <span><bdi>Alpaca SIP</bdi> · מחירי סגירה ללא התאמות</span>
      <span>מחקר בלבד · <bdi>{b.gate}</bdi></span>
    </div>
    {b.covered>0&&<div className="m14-breadth"><span>{b.rows.filter(r=>r.pct>0).length} עלו</span><span>{b.rows.filter(r=>r.pct<0).length} ירדו</span><span>{b.rows.filter(r=>r.pct===0).length} ללא שינוי</span><b>{b.rows.filter(r=>r.material).length} עברו את הסף</b></div>}
    {b.covered===0?<div className="m14-note">אין מספיק נתונים להשוואה בין הסגירות.</div>:<>
      {b.missing.length>0&&<div className="m14-note">אין נתונים להשוואה עבור <bdi>{b.missing.join(', ')}</bdi>.</div>}
      {b.top.length===0?<div className="m14-note">{b.covered===b.total?'יום שקט ברשימת המעקב. ':''}אף אחת מהמניות שנבדקו לא עברה את סף השינוי. אין מקרה להעמקה.</div>:
      <div className="m14-cards">
        {b.top.slice(0,3).map(r=><article key={r.symbol}>
          <div className="m14-line"><Pick symbol={r.symbol} onPick={onPick}/><strong><Move pct={r.pct}/></strong></div>
          <div className="m14-prices">{label[r.priority]} · <bdi dir="ltr">{money.format(r.prevClose)} → {money.format(r.close)}</bdi></div>
          <p>{r.why}</p>
          <p><strong>לבדיקה</strong> · {r.trigger}</p>
        </article>)}
      </div>}
      {review?<ReviewPanel a={review}/>:b.selected&&<div className="m14-note">נבחרה להעמקה <bdi>{b.selected}</bdi>. טרם התקבל סיכום מחקר תואם לסגירה זו.</div>}
      <div className="m14-context">
        <span>רשימת מעקב · שינוי במחיר לבדו אינו מעיד על שינוי בתזה.</span>
        <details><summary>איך נבחרו המניות?</summary>
          <p>שינוי של 3% לפחות בסגירה, או שינוי של 1.5% לפחות עם חציית ממוצע 50 יום או מחזור של פי 1.5 לפחות מממוצע 20 הימים הקודמים. הדירוג לפי גודל השינוי לשני הכיוונים. אין נתוני החזקות מאומתים בסריקה זו.</p>
          <p>המחירים מגיעים מספק אחד. הסריקה מיועדת לבחירת נושא למחקר בלבד. הסימולציות בדוחות אינן הוראות מסחר.</p>
        </details>
      </div>
    </>}
    <div className="m14-history">{b.archived?<a href="/">חזרה לסריקה העדכנית</a>:<a href="/?brief=2026-12-23">תדריך שמור ודוחות הסוכנים · 23.12.2026</a>}</div>
    <AllRows b={b} onPick={onPick}/>
  </section>
}
