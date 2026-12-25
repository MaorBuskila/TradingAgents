'use client'

import Morning14 from './Morning14'
import StockReview from './StockReview'
import {SYMBOLS} from '../lib/alpaca/adapter.mjs'
import Research13 from './Research13'
import {useEffect,useState} from 'react'

type Bar={day:string,open:number,high:number,low:number,close:number,volume:number}
type Session={day:string,early:number|null,late:number|null,next:number|null,observed:number,onTime:number,corrected:number,deadlineElapsed:boolean,notTimely:string[],missingWindows?:string[],closed?:boolean,issues?:unknown[]}
type StudyData={
  symbols:string[]
  history:{counts:Record<string,number>,complete:number,total:number,first:string|null,last:string|null}
  study:{days:Session[],observed:number,onTime:number,total:number,target:number,metTarget:boolean|null}
  quality?:{issues:{day:string,reason:string}[],revisions:unknown[],warnings:{day:string}[]}
  packet:{symbol:string,day:string,barCount:number,indicators:Record<string,number|null>,roles:{id:string}[],gate:string}|null
  audit?:{symbol:string,day:string,completed:number,conclusion:string}|null
  review?:{outputs:Record<string,string|Record<string,string>>,supported:number}|null
  chartOnly?:Omit<Bar,"volume">[]
  bars:Bar[]
}
const fmt=new Intl.NumberFormat('en-US',{maximumFractionDigits:2,minimumFractionDigits:2})
function day(d?:string|null){return d?d.split('-').reverse().join('.'):'—'}
const n=(v?:number|null)=>typeof v==='number'&&Number.isFinite(v)?fmt.format(v):'—'
const ma=[20,50,100,200]
const colors=['#ffffff','#45d477','#ffa63e','#ff5252']
const roles:Record<string,string>={
  fundamentals:'דוחות כספיים',market:'ניתוח טכני',news:'חדשות',social:'סנטימנט',bull:'תרחיש חיובי',bear:'תרחיש שלילי',
  research_manager:'מנהל המחקר',trader:'סוחר',aggressive:'סיכון גבוה',conservative:'סיכון נמוך',neutral:'סיכון מאוזן',portfolio_manager:'מנהל התיק',
}
function save(symbol:string,bars:Bar[]){
 const csv=['symbol,day,open,high,low,close,volume',...bars.map(v=>[symbol,v.day,v.open,v.high,v.low,v.close,v.volume].join(','))]
 const url=URL.createObjectURL(new Blob([csv.join('\r\n')],{type:'text/csv;charset=utf-8'}))
 const link=document.createElement('a')
 link.href=url
 link.download=symbol+'-Alpaca-raw-'+bars[bars.length-1].day+'.csv'
 link.click()
 window.setTimeout(()=>URL.revokeObjectURL(url),2000)
}

function Chart({bars,symbol}:{bars:Omit<Bar,"volume">[],symbol:string}){
 const [hidden,setHidden]=useState<number[]>([])
 const [span,setSpan]=useState(500)
 const [cursor,setCursor]=useState<number|null>(null)
 const prefix=[0]
 for(const b of bars)prefix.push(prefix[prefix.length-1]+b.close)
 const start=Math.max(0,bars.length-span)
 const visible=bars.slice(start)
 const length=visible.length
 const selected=Math.min(Math.max(cursor??length-1,0),length-1)
 const row=visible[selected]
 if(!row)return <div className="st-dark">טרם התקבלו נרות עבור <bdi>{symbol}</bdi></div>
 const series=[1,...ma].map(p=>visible.map((b,i)=>{
    const end=i+start+1
    return p===1?b.close:end<p?null:(prefix[end]-prefix[end-p])/p
 }))
 const all=series.flatMap((v,k)=>hidden.includes(k)?[]:v.filter((a):a is number=>a!==null))
 const max=Math.max(...all),min=Math.min(...all),range=max-min||1
 const x=(i:number)=>1000*i/Math.max(1,length-1)
 const y=(v:number)=>10+181*(max-v)/range
 return <div className="st-dark">
   <div className="st-line">
    <div className="st-inline"><bdi className="st-price">{symbol}　${n(row.close)}</bdi><bdi>{day(row.day)}</bdi></div>
    <div className="st-inline">{[60,200,500].map(v=><button key={v} aria-pressed={v===span} onClick={()=>{setSpan(v);setCursor(null)}}>{v} ימים</button>)}</div>
   </div>
   <div className="st-plot" dir="ltr">
    <svg viewBox="0 0 1000 201" preserveAspectRatio="none" aria-label="מחירי סגירה וממוצעים נעים בדולרים" role="img">
     {[10,55,100.5,146,191].map(v=><path key={v} d={'M0 '+v+'h1000'} vectorEffect="non-scaling-stroke" stroke="#2f4760"/>)}
     {series.map((s,k)=>hidden.includes(k)?null:<polyline key={k} fill="none" vectorEffect="non-scaling-stroke" strokeWidth={k?1.55:2} stroke={k?colors[k-1]:'#70dbfb'} points={s.map((v,i)=>v===null?'':x(i).toFixed(1)+','+y(v).toFixed(1)).join(' ')}/>)}
     <path d={'M'+x(selected)+' 0v201'} stroke="#a7c9e4" strokeDasharray="4 4" vectorEffect="non-scaling-stroke"/>
    </svg>
    <div className="st-scale"><span>{n(max)}</span><span>{n((min+max)/2)}</span><span>{n(min)}</span></div>
    <input type="range" aria-label="בחירת יום מסחר" min="0" max={length-1} value={selected} aria-valuetext={day(row.day)+' $'+n(row.close)} onChange={e=>setCursor(+e.target.value)} onPointerMove={e=>{
      if(e.pointerType==='mouse'){const box=e.currentTarget.getBoundingClientRect();setCursor(Math.round((e.clientX-box.left)/box.width*(length-1)))}
    }} onPointerLeave={e=>{if(e.pointerType==='mouse')setCursor(null)}}/>
   </div>
   <div className="st-line st-dates" dir="ltr"><span>{day(visible[0].day)}</span><span>{day(visible[length-1].day)}</span></div>
   <div className="st-key" dir="ltr"><b style={{color:'#70dbfb'}}>סגירה</b>{ma.map((period,i)=>
     <button key={period} aria-pressed={!hidden.includes(i+1)} onClick={()=>setHidden(hidden.includes(i+1)?hidden.filter(v=>v!==i+1):[...hidden,i+1])}>
      <i style={{background:colors[i]}}/>MA{period} <b>{n(series[i+1][selected])}</b>
     </button>)}</div>
 </div>
}

function Timeline({study:s}:{study:StudyData['study']}){
 return <details className="st-time">
  <summary><b>ניסוי יציבות · 10 ימי מסחר</b><span>בזמן <bdi>{s.onTime} / {s.total}</bdi> · יעד {s.target}</span></summary>
  <p>כל מניה נספרת פעם ביום. נר שנקלט עד 05:00 בישראל למחרת נספר בזמן. מקף מציין חלון שלא נמדד.</p>
  <table><thead><tr>{['יום','מוקדם','מאוחר','חוזר','בזמן','תיקונים'].map(h=><th key={h}>{h}</th>)}</tr></thead>
   <tbody>{s.days.map(d=><tr key={d.day}>
    <td><bdi>{day(d.day).slice(0,5)}</bdi>{!!d.missingWindows?.length&&' *'}</td>
    {[d.early,d.late,d.next].map((v,i)=><td key={i}>{v??'—'}</td>)}
    <td>{!d.deadlineElapsed&&d.early===null&&d.late===null?'—':d.onTime}</td><td>{d.observed?d.corrected:'—'}</td>
   </tr>)}</tbody>
  </table>
  <p>יעד זמינות של 99% · {s.metTarget===null?'עדיין אין תוצאה סופית':s.metTarget?'היעד הושג':'היעד לא הושג'}</p>
  {s.days.filter(d=>d.notTimely?.length).map(d=><p key={d.day}><bdi>{day(d.day)}</bdi> · לא התקבלו במועד · <bdi>{d.notTimely.join(', ')}</bdi></p>)}
  {s.days.some(d=>d.missingWindows?.length)&&<p>* חלון מדידה חלף ללא דגימה.</p>}
 </details>
}

export default function Study(){
 const [symbol,setSymbol]=useState('NVDA')
 const [data,setData]=useState<StudyData|null>(null)
 const [tick,setTick]=useState(0)
 const [state,setState]=useState('loading')
 function pick(s:string,scroll=true){
   if(!SYMBOLS.includes(s))return
   setSymbol(s)
   const url=new URL(window.location.href)
   url.searchParams.set('symbol',s)
   if(scroll)url.hash='ta-chart'
   window.history.replaceState(window.history.state,'',url)
   if(scroll){
     const area=document.getElementById('ta-chart')
     area?.focus({preventScroll:true})
     area?.scrollIntoView({block:'start'})
   }
 }
 useEffect(()=>{
   const s=new URLSearchParams(window.location.search).get('symbol')
   if(s&&SYMBOLS.includes(s))pick(s)
 },[])

 useEffect(()=>{
   const ctl=new AbortController()
   let current=true
   setState('loading')
   const timeout=window.setTimeout(()=>ctl.abort(),30000)
   fetch('/api/study?symbol='+encodeURIComponent(symbol),{cache:'no-store',signal:ctl.signal}).then(async response=>{
     if(!response.ok)throw Error()
     const result:StudyData=await response.json()
     if(!result.history||!result.study||!Array.isArray(result.study.days)||!Array.isArray(result.symbols)||!result.symbols.includes(symbol)||
       !Array.isArray(result.bars)||result.bars.some((b,i)=>!Number.isFinite(b.close)||!/^\d{4}-\d\d-\d\d$/.test(b.day)||(i>0&&b.day<=result.bars[i-1].day))||
       (result.packet&&result.packet.symbol!==symbol))throw Error()
     if(current){setData(result);setState('ready')}
   }).catch(()=>{if(current)setState('error')}).finally(()=>window.clearTimeout(timeout))
   return ()=>{current=false;ctl.abort();window.clearTimeout(timeout)}
 },[symbol,tick])
 const ready=data&&state==='ready'&&data.packet?.symbol===symbol
 const p=ready?data.packet:null
 const audit=ready?data.audit:null
 const a=p?.indicators
 const last=data?.bars[data.bars.length-1]
 return <>
   <Morning14 key={tick} onPick={s=>pick(s)}/>
   <section className="st" aria-busy={state==='loading'}>
   <div className="st-line">
    <div><bdi className="st-brand">ALPACA SIP　/　v23.16</bdi><h2>כיסוי נתוני השוק</h2></div>
    <button className="ta-save" disabled={state==='loading'} onClick={()=>setTick(v=>v+1)}>רענון</button>
   </div>
   {data&&<div className="st-metrics">
     <div><span>היסטוריה</span><strong><bdi>{data.history.total.toLocaleString('en-US')}</bdi></strong><small>{data.history.complete} מניות עם 500 נרות</small></div>
     <div><span>מדידות בניסוי</span><strong><bdi>{data.study.observed} / {data.study.total}</bdi></strong><small>{data.study.days.filter(v=>v.closed).length} ימי מסחר שחלון המעקב שלהם הסתיים</small></div>
     <div><span>סוכנים מחוברים</span><strong><bdi>{p?.roles?.length??0} / 12</bdi></strong><small>{audit?<><bdi>{audit.symbol}</bdi> · {audit.completed} השלימו</>:'טרם תועדה הרצה'}</small></div>
   </div>}
   <div id="ta-chart" tabIndex={-1} className="st-surface" aria-label={'מחקר מניה · '+symbol}>
     <h3 className="sr-stock">מחקר מניה · <bdi>{symbol}</bdi></h3>
     <div className="st-line st-select">
       <div className="st-inline">
        <label><select aria-label="בחירת מניה" dir="ltr" value={symbol} onChange={e=>pick(e.target.value,false)}>{(data?.symbols??[symbol]).map(s=><option key={s}>{s}</option>)}</select></label>
        {ready&&<span>{data.bars.length} נרות · ללא התאמות</span>}
       </div>
       {ready&&last&&<button className="ta-save" onClick={()=>save(symbol,data.bars)}>שמירת CSV</button>}
     </div>
     <StockReview key={symbol+':'+tick} symbol={symbol} marketDay={ready?last?.day:undefined}/>
     {state==='ready'&&data?.chartOnly?.length===500?<><p role="status">מחירי הסגירה זמינים. המחזור השתנה בין קריאות ב־10% לפחות. המחקר ממתין לקריאה חוזרת.</p>
       <Chart key={symbol} bars={data.chartOnly} symbol={symbol}/></>:!ready?<p role="status">{state==='loading'?'טוען סדרת מחירים…':state==='ready'&&data?.quality?.issues.length?
       <>המחקר מושהה עד לבדיקת נתוני הסגירה. <a href={`https://www.nasdaq.com/market-activity/stocks/${symbol.toLowerCase()}/historical`} target="_blank" rel="noopener noreferrer">השוואה ידנית ב־Nasdaq</a> ·  {data.quality.issues.map(i=><span key={i.day+i.reason}><bdi>{i.day}</bdi> · {i.reason==='material_revision'?'שינוי מהותי בין קריאות':i.reason==='check_corporate_action'?'נדרשת בדיקת אירוע חברה':'נר חסר או לא תקין'} </span>)}</>
       :'לא ניתן לטעון את הנתונים. יש לנסות לרענן את התצוגה.'}</p>:<>
       {data.quality?.warnings.some(w=>w.day===last?.day)&&<p>מחזור חריג ביחס ל־20 ימי המסחר הקודמים. כדאי לבדוק את נתוני המחזור.</p>}
       <Chart key={symbol} bars={data.bars} symbol={symbol}/>
       {last&&a&&<div className="st-factors">
        <span>בסגירת <bdi>{day(last.day)}</bdi></span>
        {[['RSI 14',a.rsi_14],['MACD',a.macd],['Signal',a.macds],['ATR',a.atr]].map(([label,v])=><bdi key={String(label)}>{label} <b>{n(Number.isFinite(v)?Number(v):null)}</b></bdi>)}
       </div>}
       {audit&&<p>היסטוריית מחקר v23.12 · <bdi>{audit.symbol}</bdi> · <bdi>{day(audit.day)}</bdi> · {audit.completed} מתוך 12 סוכנים השלימו · <bdi>{audit.conclusion}</bdi></p>}
       {data.review&&audit&&<details className="st-review"><summary>דוחות קודמים מ־v23.12 · {data.review.supported} עם הפניות לנתוני השוק</summary>
        <p>סימולציית מחקר ל־<bdi>{day(audit.day)}</bdi> · מקור יחיד. בהרצת v23.12 המקורית חסרו חדשות, סנטימנט ודוחות כספיים. אין אישור למסחר.</p>
        {Object.entries(data.review.outputs).map(([id,report])=><details key={id}>
          <summary>{roles[id]??id}</summary>
          {(typeof report==='string'?[report]:Object.values(report)).map((v,i)=><p key={i} dir="auto">{v}</p>)}
        </details>)}
       </details>}
       {p?.roles?.length?<details><summary>תפקידי המחקר שמקבלים את הנתונים</summary><p>{p.roles.map(r=>roles[r.id]??r.id).join(' · ')}</p></details>:null}
     </>}
   </div>
   <Research13 symbol={symbol}/>
   {data&&<Timeline study={data.study}/>}
 </section>
 </>
}
