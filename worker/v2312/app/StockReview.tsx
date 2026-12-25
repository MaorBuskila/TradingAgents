'use client'
import {useEffect,useState} from 'react'

import {groups,latestUrl,resolveReview,reviewUrl,type Review} from './reviewSelection'
const local=new Intl.DateTimeFormat('he-IL',{timeZone:'Asia/Jerusalem',dateStyle:'short',timeStyle:'short',hourCycle:'h23'})
const short=(s:string)=>s.split('-').reverse().join('.')
export default function StockReview({symbol,marketDay,archiveDay=null}:{symbol:string,marketDay?:string,archiveDay?:string|null}){
  const [state,setState]=useState<{kind:'loading'|'empty'|'error'}|{kind:'ready',review:Review}>({kind:'loading'})
  const [retry,setRetry]=useState(0)
  const [all,setAll]=useState(false)
  useEffect(()=>{
    let active=true
    const ctrl=new AbortController()
    const timer=window.setTimeout(()=>ctrl.abort(),30000)
    setState({kind:'loading'})
    async function load(){
      const res=await fetch(reviewUrl(symbol,archiveDay),{cache:'no-store',signal:ctrl.signal})
      if(res.status===404&&archiveDay!==null){
        if(active)setState({kind:'empty'})
        return
      }
      if(!res.ok)throw Error()
      const review=resolveReview(await res.json(),symbol,archiveDay)
      if(active)setState(review===null?{kind:'empty'}:{kind:'ready',review})
    }
    load().catch(()=>{if(active)setState({kind:'error'})}).finally(()=>clearTimeout(timer))
    return ()=>{active=false;ctrl.abort();clearTimeout(timer)}
  },[symbol,archiveDay,retry])
  const archiveLink=archiveDay!==null&&<p className="sr-note">דוח מהארכיון · <bdi>{short(archiveDay)}</bdi> · <a href={latestUrl(symbol)}>מעבר לדוח האחרון של <bdi>{symbol}</bdi></a></p>
  if(state.kind!=='ready')return <section className="sr-card" aria-label={'דוח הסוכנים · '+symbol}>
    <h4>דוח הסוכנים · <bdi>{symbol}</bdi></h4>
    {archiveLink}
    <p role="status">{state.kind==='loading'?'טוען את הדוח…':state.kind==='empty'?(archiveDay!==null?'אין דוח למניה זו בתאריך הנבחר.':'טרם הופק דוח סוכנים למניה זו. עדיין אין החלטת מנהל.'):'לא ניתן לטעון את הדוח כרגע.'}</p>
    {state.kind==='error'&&<button type="button" className="ta-save" onClick={()=>setRetry(v=>v+1)}>ניסיון נוסף</button>}
  </section>
  const r=state.review
  if(r.symbol!==symbol)return null
  const a=r.analysis
  return <section className="sr-card" aria-labelledby="sr-decision">
    <div className="sr-line">
      <h4 id="sr-decision">החלטת מנהל התיק · <bdi>{symbol}</bdi></h4>
      <strong className="sr-wait">{a.rating?`${a.rating} · סימולציה בלבד · Wait`:"המתנה · Wait"}</strong>
    </div>
    {archiveLink}
    <div className="sr-meta">
      <span>מחירי סגירת <bdi>{short(r.day)}</bdi></span>
      <span>תמונת מידע מ־<bdi>{local.format(Date.parse(a.observedAt))}</bdi> שעון ישראל</span>
      <span>{a.reports.length}/12 סוכנים · {a.supported} דוחות נתמכים בראיות</span>
    </div>
    {marketDay&&marketDay!==r.day&&<p className="sr-alert">דוח שמור מסגירה קודמת. הגרף עשוי להציג מחירים חדשים יותר. אין כאן החלטה חדשה עבור הסגירה האחרונה.</p>}
    <p>{a.summary}</p>
    <p><b>טיעון נגדי</b> · {a.counter}</p>
    <p><b>מתי לבחון מחדש</b> · {a.trigger}</p>
    <div className="sr-line sr-heading">
      <h4>כל 12 הדוחות</h4>
      <button className="ta-save" type="button" onClick={()=>setAll(v=>!v)}>{all?'סגירת כל הדוחות':'פתיחת כל הדוחות'}</button>
    </div>
    <div className="sr-groups">
      {groups.map(g=><div key={g.label} className="sr-group">
        <h5>{g.label}</h5>
        {g.ids.map(id=>{
          const report=a.reports.find(t=>t.id===id)!
          return <details key={id+':'+all} open={all}>
            <summary>{report.label}</summary>
            <div className="sr-body" dir="auto">{report.body}</div>
          </details>
        })}
      </div>)}
    </div>
    <p className="sr-note">{a.note} הדירוגים בדוחות מיועדים לסימולציה בלבד.</p>
    <div className="sr-links">{a.links.map(l=><a key={l.url} href={l.url} target="_blank" rel="noreferrer">{l.label}</a>)}</div>
  </section>
}
