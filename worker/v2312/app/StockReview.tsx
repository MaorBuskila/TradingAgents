'use client'
import {useEffect,useState} from 'react'

type Report={id:string,label:string,body:string}
type Review={
  symbol:string,day:string,gate:'Wait',trading_approved:false,
  analysis:{rating?:string,symbol:string,observedAt:string,supported:number,summary:string,counter:string,trigger:string,note:string,
    links:{label:string,url:string}[],reports:Report[]}
}
const local=new Intl.DateTimeFormat('he-IL',{timeZone:'Asia/Jerusalem',dateStyle:'short',timeStyle:'short',hourCycle:'h23'})
const short=(s:string)=>s.split('-').reverse().join('.')
const groups=[
  {label:'מחקר',ids:['market','social','news','fundamentals']},
  {label:'דיון והמלצה',ids:['bull','bear','research_manager','trader']},
  {label:'הערכת סיכון והכרעה',ids:['aggressive','conservative','neutral','portfolio_manager']}
]
function checked(value:unknown,s:string):value is Review {
  const r=value as Review|null
  const a=r?.analysis
  return !!r&&r.symbol===s&&r.gate==='Wait'&&r.trading_approved===false&&/^\d{4}-\d\d-\d\d$/.test(r.day)&&
    !!a&&a.symbol===s&&Number.isFinite(Date.parse(a.observedAt))&&Array.isArray(a.reports)&&a.reports.length===12&&
    groups.flatMap(g=>g.ids).every(id=>a.reports.filter(x=>x.id===id&&typeof x.body==='string').length===1)&&Array.isArray(a.links)
}
export default function StockReview({symbol,marketDay}:{symbol:string,marketDay?:string}){
  const [state,setState]=useState<{kind:'loading'|'empty'|'error'}|{kind:'ready',review:Review}>({kind:'loading'})
  const [retry,setRetry]=useState(0)
  const [all,setAll]=useState(false)
  useEffect(()=>{
    let active=true
    const ctrl=new AbortController()
    const timer=window.setTimeout(()=>ctrl.abort(),30000)
    setState({kind:'loading'})
    fetch('/api/morning14?symbol='+encodeURIComponent(symbol),{cache:'no-store',signal:ctrl.signal}).then(async res=>{
      if(!res.ok)throw Error()
      const data=await res.json() as {symbol?:unknown,review?:unknown}
      if(data.symbol!==symbol || (data.review!==null&&!checked(data.review,symbol)))throw Error()
      if(active)setState(data.review===null?{kind:'empty'}:{kind:'ready',review:data.review})
    }).catch(()=>{if(active)setState({kind:'error'})}).finally(()=>clearTimeout(timer))
    return ()=>{active=false;ctrl.abort();clearTimeout(timer)}
  },[symbol,retry])
  if(state.kind!=='ready')return <section className="sr-card" aria-label={'דוח הסוכנים · '+symbol}>
    <h4>דוח הסוכנים · <bdi>{symbol}</bdi></h4>
    <p role="status">{state.kind==='loading'?'טוען את הדוח…':state.kind==='empty'?'טרם הופק דוח סוכנים למניה זו. עדיין אין החלטת מנהל.':'לא ניתן לטעון את הדוח כרגע.'}</p>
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
