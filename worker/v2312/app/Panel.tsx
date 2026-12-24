'use client'

import Study from './Study'

import {useEffect, useRef, useState} from 'react'

type Quote = {symbol:string,open:number,high:number,low:number,close:number,volume:number}
type Run = {status:'ok'|'partial'|'blocked'|'error', reason:string|null, day:string, asOf:string, requests:number, rows:Quote[]}
type Snapshot = {day:string,symbols:string[],keyReady:boolean,secretReady:boolean,storageReady:boolean,last:Run|null,success:Run|null,error?:string|null}

const names:Record<string,string> = {
  NVDA:'NVIDIA', AAPL:'Apple', MSFT:'Microsoft', AMZN:'Amazon', GOOGL:'Alphabet', META:'Meta Platforms',
  TSLA:'Tesla', AVGO:'Broadcom', AMD:'Advanced Micro Devices', INTC:'Intel', QCOM:'Qualcomm', MU:'Micron Technology',
  AMAT:'Applied Materials', LRCX:'Lam Research', ADI:'Analog Devices', TXN:'Texas Instruments', CSCO:'Cisco',
  ORCL:'Oracle', CRM:'Salesforce', IBM:'IBM', ADBE:'Adobe', NFLX:'Netflix', COST:'Costco', WMT:'Walmart',
  HD:'Home Depot', NKE:'Nike', MCD:'McDonald’s', SBUX:'Starbucks', KO:'Coca-Cola', PEP:'PepsiCo', PG:'Procter & Gamble',
  JNJ:'Johnson & Johnson', PFE:'Pfizer', MRK:'Merck', ABBV:'AbbVie', LLY:'Eli Lilly', UNH:'UnitedHealth',
  JPM:'JPMorgan Chase', BAC:'Bank of America', GS:'Goldman Sachs', V:'Visa', MA:'Mastercard', XOM:'ExxonMobil',
  CVX:'Chevron', CAT:'Caterpillar', GE:'GE Aerospace', BA:'Boeing', DIS:'Disney', CRH:'CRH', CTSH:'Cognizant',
}

const icons = {
 lock:'M7 10V7a5 5 0 0 1 10 0v3M5 10h14v11H5zM12 14v3',
 search:'M16 16l5 5M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0',
 cycle:'M20 11a8 8 0 0 0-14.5-4L3 10m0 0V4m0 6h6M4 13a8 8 0 0 0 14.5 4L21 14m0 0v6m0-6h-6',
 file:'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
 ok:'m4 12 5 5L20 6',
 missing:'M12 5v9m0 4v1',
 date:'M3 6h18v15H3zM7 3v5m10-5v5M3 11h18m-13 5h2',
}
function Icon({name}:{name:keyof typeof icons}) {
 return <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" fill="none"><path d={icons[name]}/></svg>
}
const price = new Intl.NumberFormat('en-US',{minimumFractionDigits:2,maximumFractionDigits:5})
const vol = new Intl.NumberFormat('en-US',{maximumFractionDigits:4})
const date = (s:string) => new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Jerusalem',day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit',second:'2-digit'}).format(new Date(s))

function describe(reason?:string|null){
 switch(reason){
  case 'access_denied':return 'Alpaca דחתה את הבקשה. יש לבדוק ששני המפתחות מאותו חשבון ושיש גישה לנתוני SIP היסטוריים.'
  case 'rate_limited':return 'חריגה ממכסת הבקשות אצל Alpaca. כדאי להמתין לפני ניסיון נוסף.'
  case 'transport_unavailable':return 'לא התקבל מענה מ־Alpaca בזמן. אפשר לנסות שוב מאוחר יותר.'
  case 'missing_credentials':return 'חסרים מפתחות תקינים של Alpaca בסביבת הפיתוח.'
  case 'missing_symbols':return 'חלק מהסימולים לא התקבלו. ניתן לסנן את הרשימה לפי נתונים חסרים.'
  case 'storage_error':case 'storage_unavailable':return 'יש לבדוק את חיבור מסד הנתונים של סביבת הפיתוח.'
  case 'busy':case 'check_in_progress':case 'in_progress':return 'כבר מתבצעת בדיקה. יש לרענן את התצוגה בעוד רגע.'
  case 'stale_check':return 'בדיקה אחרת הסתיימה בינתיים. יש לרענן את התצוגה.'
  case 'cooldown':return 'יש להמתין לפני הפעלת בדיקה נוספת.'
  case 'unauthorized':case 'forbidden':return 'הגישה לסביבה פרטית. יש להתחבר מחדש דרך חשבון הבעלים.'
  default:return 'הבדיקה לא הושלמה. אפשר לרענן את התצוגה ולבדוק את הגדרות החיבור.'
 }
}

function download(run:Run, symbols:string[]){
 const records = new Map(run.rows.map(q=>[q.symbol,q]))
 const lines = symbols.map(s=>{
  const q=records.get(s)
  return [run.day,run.asOf,s,q?'received':'missing',q?.open,q?.high,q?.low,q?.close,q?.volume].join(',')
 })
 const url=URL.createObjectURL(new Blob([['session,checked_at,ticker,status,open,high,low,close,volume',...lines].join('\r\n')],{type:'text/csv;charset=utf-8'}))
 const link=document.createElement('a')
 link.href=url
 link.download='alpaca-sip-'+run.day+'.csv'
 link.click()
 window.setTimeout(()=>URL.revokeObjectURL(url),2000)
}

function Ring({n}:{n:number|null}){
 return <div className="ta-ring" aria-label={n===null?'טרם נמדד':n+' מתוך 50'}>
  <svg viewBox="0 0 164 164" aria-hidden="true">
   {Array.from({length:50},(_,i)=><path key={i} d="M82 5V16" transform={'rotate('+7.2*i+' 82 82)'} stroke={i<(n??0)?'#55dfcb':'#42576f'} strokeLinecap="round" strokeWidth="3.6"/>)}
  </svg>
  <div><b dir="ltr">{n??'—'}<span> / 50</span></b><small>{n===null?'טרם נמדד':'נרות תקינים'}</small></div>
 </div>
}

function Setup({data}:{data:Snapshot}){
 const vars:[string,boolean][]=[['APCA_API_KEY_ID',data.keyReady],['APCA_API_SECRET_KEY',data.secretReady]]
 const missing=!data.keyReady||!data.secretReady
 return <details className="ta-setup" open={missing||!data.storageReady}>
  <summary><span className="ta-inline"><Icon name="lock"/>הגדרות החיבור</span>
    <span className="ta-inline ta-health">{vars.map(([key,ready],i)=><span key={key} className={ready?'good':'warn'}><Icon name={ready?'ok':'missing'}/>{i===0?'מזהה':'סוד'}</span>)}<span className={data.storageReady?'good':'warn'}><Icon name={data.storageReady?'ok':'missing'}/>אחסון</span></span>
  </summary>
  <div className="ta-instructions">
   {missing?<p>ב־<a href="https://chatgpt.com/sites" target="_blank" rel="noopener noreferrer">ChatGPT Sites</a> פותחים את <bdi>TradingAgents Dev</bdi>, וב־<bdi>Settings</bdi> מגדירים את שני המשתנים כ־<bdi>Secret</bdi>. שומרים ומפרסמים מחדש את אתר הפיתוח הפרטי בלבד.</p>:<p>שני המשתנים מוגדרים בסביבת הפיתוח. תוקף המפתחות נבדק רק בעת פנייה ל־Alpaca.</p>}
   <ul>{vars.map(([k,ok])=><li key={k}><code dir="ltr">{k}</code><b className={ok?'good':'warn'}>{ok?'מוגדר':'חסר'}</b></li>)}</ul>
   {!data.storageReady&&<p className="warn">מסד הנתונים אינו זמין.</p>}
  </div>
 </details>
}

function Row({symbol,quote:q,state}:{symbol:string,quote?:Quote,state:string}){
 const pct=q&&q.high>q.low?(q.close-q.low)/(q.high-q.low)*100:50
 return <li className="ta-grid ta-record">
  <div className="ta-stock" dir="ltr"><b>{symbol}</b><span>{names[symbol]}</span></div>
  <span className={'ta-mark '+(q?'good':state==='חסר'?'warn':'')}>{q&&<Icon name="ok"/>}{q?'התקבל':state}</span>
  {q?<><span className="ta-close"><small>סגירה</small><b dir="ltr">{price.format(q.close)}</b></span>
    <span className="ta-open"><small>פתיחה</small><bdi>{price.format(q.open)}</bdi></span>
    <div className="ta-range"><small>טווח יומי</small><div dir="ltr"><span>{price.format(q.low)}</span><i aria-hidden="true"><s style={{left:pct+'%'}}/></i><span>{price.format(q.high)}</span></div></div>
    <span className="ta-vol"><small>מחזור</small><bdi>{vol.format(q.volume)}</bdi></span></>:
   <span className="ta-empty">{state==='חסר'?'לא התקבל נר תקין לתאריך המבוקש':'—'}</span>}
 </li>
}

export default function Panel(){
 const [data,setData]=useState<Snapshot|null>(null)
 const [busy,setBusy]=useState<'read'|'check'|null>('read')
 const [error,setError]=useState('')
 const [query,setQuery]=useState('')
 const [filter,setFilter]=useState('all')
 const [previous,setPrevious]=useState(false)
 const gate=useRef(false)
 async function load(check=false){
  if(gate.current)return
  gate.current=true
  setBusy(check?'check':'read')
  setError('')
  const ctl=new AbortController()
  const timer=setTimeout(()=>ctl.abort(),60000)
  try{
   const r=await fetch('/api/panel',{cache:'no-store',signal:ctl.signal,...(check?{method:'POST',headers:{'X-TA-Check':'1'}}:{})})
   if([401,403].includes(r.status)){setData(null);setError(describe('unauthorized'));return}
   const s=await r.json() as Snapshot
   if(s.error||!r.ok)setError(describe(s.error))
   if(s.day!=='2026-12-23'||!Array.isArray(s.symbols)||s.symbols.length!==50||s.symbols.some(k=>!Object.hasOwn(names,k))||new Set(s.symbols).size!==50){
    if(!s.error)setError('רשימת המניות לא זמינה כרגע. יש לרענן את התצוגה.')
    return
   }
   setData(s)
   setPrevious(false)
   setFilter('all')
  }catch{setError('לא התקבלה תשובה מהאתר. יש לרענן את התצוגה כדי לבדוק אם התוצאה נשמרה.')}
  finally{clearTimeout(timer);setBusy(null);gate.current=false}
 }
 useEffect(()=>{void load()},[])
 const ready=data?.keyReady&&data.secretReady&&data.storageReady
 const current=data?.last
 const canCompare=!!data?.success&&data.success.asOf!==current?.asOf
 const run=previous&&canCompare?data?.success:current
 const measured=run?.status==='ok'||run?.status==='partial'
 const quotes=new Map((measured?run.rows:[]).map(q=>[q.symbol,q]))
 const n=measured?quotes.size:null
 const state=measured?'חסר':busy==='check'?'בבדיקה':run?'לא נמדד':'ממתין'
 const symbols=data?.symbols??[]
 const q=query.trim().toLowerCase()
 const rows=symbols.filter(s=>(!q||s.toLowerCase().includes(q)||names[s].toLowerCase().includes(q))&&
  (!measured||filter==='all'||(filter==='received')===quotes.has(s)))
 const headline=busy==='check'?'אוסף נתונים מ־Alpaca…':!data?'':!ready?'נדרשת השלמת ההגדרות':!run?'מוכן לבדיקה':previous?'תוצאה שמורה':run.status==='ok'?'התקבלו כל 50 המניות':run.status==='partial'?'התקבלו נתונים חלקיים':run.status==='blocked'?'הבדיקה חסומה':'הבדיקה נכשלה'
 return <div className="ta" dir="rtl" lang="he">
  <header className="ta-header"><div className="ta-wrap">
   <span className="ta-private"><Icon name="lock"/>פיתוח פרטי</span>
   <div className="ta-brand" dir="ltr"><svg width="29" height="27" viewBox="0 0 29 27" aria-hidden="true"><path fill="#008d80" d="M0 25 4 12h6L6 25Z"/><path fill="#e99943" d="M9 25 15 5h6l-6 20Z"/><path fill="#2563a0" d="M18 25 25 1h4l-7 24Z"/></svg>TradingAgents <span>DEV</span></div>
  </div></header>
  <main className="ta-wrap">
   <Study />
   <details className="archive-panel">
   <summary>בדיקת החיבור הראשונית · 23.12.2026</summary>
   <section className="ta-hero">
    <div className="ta-main">
     <div className="ta-meta"><bdi>Alpaca · SIP</bdi><span><Icon name="date"/><bdi>23.12.2026</bdi></span></div>
     <h2>בדיקת נתוני מסחר</h2>
     <p>נרות יומיים ל־50 מניות בארה״ב לפי יום המסחר שנבחר, ללא התאמות מחיר.</p>
    </div>
    <Ring n={n}/>
    <div className="ta-actions">
      <button className="ta-primary" disabled={!ready||!!busy} onClick={()=>load(true)}><Icon name="cycle"/>{busy==='check'?'הבדיקה מתבצעת…':current?'בדיקה חוזרת':'הפעלת בדיקה'}</button>
      <span role="status">{headline||(!busy?'הנתונים לא זמינים':'טוען הגדרות…')}</span>
    </div>
   </section>
   {error&&<div className="ta-notice" role="alert">{error}</div>}
   {data&&<Setup data={data}/>}
   <div className="ta-history">
    <div>{run?<span>מועד הבדיקה בישראל · <bdi>{date(run.asOf)}</bdi> · בקשות לספק {run.requests}</span>:data?'טרם נשמרה בדיקה':''}
     {canCompare&&<button className="ta-link" onClick={()=>{setPrevious(!previous);setFilter('all')}}>{previous?'הצגת הניסיון האחרון':'הצגת התוצאה התקינה האחרונה'}</button>}
    </div>
    <button className="ta-link" disabled={!!busy} onClick={()=>load()}><Icon name="cycle"/>רענון תצוגה</button>
   </div>
   {run&&run.status!=='ok'&&<div className="ta-notice">{describe(run.reason)}</div>}
   {data&&<section className="ta-table">
    <div className="ta-caption"><div><h2>מניות המדגם</h2><p>מחירים בדולר · מחזור במניות</p></div>
     {measured&&<button className="ta-save" onClick={()=>download(run,symbols)}><Icon name="file"/>שמירת CSV</button>}
    </div>
    <div className="ta-tools">
     <label className="ta-search"><Icon name="search"/><input type="search" aria-label="חיפוש סימול או חברה" placeholder="חיפוש סימול או חברה" value={query} onChange={e=>setQuery(e.target.value)}/></label>
     {measured?<div className="ta-options">{[['all','הכול',50],['received','התקבלו',quotes.size],['missing','חסרות',50-quotes.size]].map(([k,title,c])=><button key={k} aria-pressed={filter===k} onClick={()=>setFilter(String(k))}>{title} <b>{c}</b></button>)}</div>:<span>מוצגות {rows.length} מתוך 50</span>}
    </div>
    <div className="ta-grid ta-cols"><span>מניה</span><span>מצב</span><span>סגירה</span><span>פתיחה</span><span>טווח יומי</span><span>מחזור</span></div>
    <ul>{rows.map(s=><Row key={s} symbol={s} quote={quotes.get(s)} state={state}/>)}</ul>
    {!rows.length&&<div className="ta-none">אין מניות התואמות לסינון. <button className="ta-link" onClick={()=>{setFilter('all');setQuery('')}}>ניקוי סינון</button></div>}
   </section>}
   </details>
   <footer><bdi>TradingAgents Dev · v23.15</bdi><span>בדיקה היסטורית ממקור יחיד · ללא ביצוע מסחר</span></footer>
  </main>
 </div>
}
