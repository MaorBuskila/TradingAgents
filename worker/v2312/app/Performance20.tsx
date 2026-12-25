'use client'
import {useEffect,useState} from 'react'
import './performance20.css'
import {benchmarkCoverage,sampleSummary} from './benchmarkCoverage'
type N=number|null
type Stats={count:number,meanPct:N,medianPct:N,winPct:N,maePct:N,mfePct:N,spyPct:N,qqqPct:N,spyCount:number,qqqCount:number,pending:number}
type Group={signals:number,horizons:Record<number,Stats>}
type Entry={symbol:string,day:string,rating:string,technicalPick:string|null,completedAt:string,
  outcomes:Record<number,{status:string,netPct:N,entryDay:string,exitDay:string,excess:{SPY:N,QQQ:N}}>,
  roles:{id:string,stance:string|null,supported:boolean|null}[]}
type Data={stocks:Record<string,Group>,benchmarkError:string|null,report:Group&{start:string,end:string,skipped:number,quiet:number,
  byTrigger:Record<string,Record<number,Stats>>,portfolio:Record<number,{totalPct:N,sharpe:N,maxDrawdownPct:N,trades:number,open:boolean,positions:{symbol:string,entryDay:string,through:string,closed:boolean,netPct:number}[]}>},
  ledger:{entries:Entry[],quiet:number,excluded:number,summary:{horizon:number,pairedCount:number,meanSpreadPct:N}[],
  roleStats:{id:string,reports:number,supported:number,stances:{stance:string,horizon:number,count:number,meanPct:N}[]}[]}}
const pct=(v:N)=>!Number.isFinite(v)||v==null?'—':v.toFixed(2)+'%'
const num=(v:N)=>!Number.isFinite(v)||v==null?'—':v.toFixed(2)
const labels=['טכני','סנטימנט','חדשות','דוחות כספיים','תרחיש חיובי','תרחיש שלילי','מנהל מחקר','סוחר','סיכון גבוה','סיכון נמוך','סיכון מאוזן','מנהל תיק']
const triggers:Record<string,string>={move:'תנועה בלבד',cross:'חציית ממוצע 50',volume:'מחזור חריג',both:'חצייה ומחזור חריג'}
function Line({label,value}:{label:string,value:string}){
 return <div className="p20-line"><span>{label}</span><bdi dir="ltr">{value}</bdi></div>
}
function Benchmark({ticker,total,matched,spread}:{ticker:string,total:number,matched:number,spread:N}){
 const {state,ratio,value}=benchmarkCoverage(total,matched,spread)
 const title=state==='full'?'כיסוי מלא':state==='partial'?'כיסוי חלקי':state==='invalid'?'כיסוי לא ידוע':'אין פער זמין'
 return <div className="p20-coverage" data-state={state}>
  <span>פער מול <bdi>{ticker}</bdi></span>
  <strong>{title} <bdi dir="ltr">{ratio}</bdi></strong>
  <bdi dir="ltr">{num(value)}</bdi>
 </div>
}
function StatsBlock({s}:{s?:Stats}){
 if(!s)return <p role="status">חסרים נתונים לטווח הזה.</p>
 const sample=<p className="p20-sample">{sampleSummary(s.count,s.pending)}</p>
 if(!Number.isSafeInteger(s.count)||s.count<=0)return sample
 return <>
  {sample}
  <div className="p20-grid">
    <Line label="תשואה ממוצעת נטו" value={pct(s.meanPct)}/>
    <Line label="חציון" value={pct(s.medianPct)}/>
    <Line label="תשואות חיוביות" value={pct(s.winPct)}/>
    <Line label="שפל ממוצע מהכניסה" value={pct(s.maePct)}/>
    <Line label="שיא ממוצע מהכניסה" value={pct(s.mfePct)}/>
  </div>
  <Benchmark ticker="SPY" total={s.count} matched={s.spyCount} spread={s.spyPct}/>
  <Benchmark ticker="QQQ" total={s.count} matched={s.qqqCount} spread={s.qqqPct}/>
  <small>הפער בנקודות אחוז מחושב רק לתצפיות עם תאריכים תואמים. הכיסוי מציג כמה מהתצפיות שהושלמו נכללו בהשוואה לכל קרן. בכיסוי חלקי המדגמים עשויים להיות שונים.</small>
 </>
}
function Decision({entry:e,h}:{entry:Entry,h:number}){
 const x=e.outcomes?.[h]
 return <details><summary><bdi>{e.day} · {e.symbol} · {e.rating}</bdi>　{x?.status==='ok'?<bdi>{pct(x.netPct)}</bdi>:x?.status==='pending'?'ממתין לנתונים':'חסרים נתונים'}</summary>
 <p>הבחירה הטכנית הייתה <bdi>{e.technicalPick??'ללא מועמדת'}</bdi>. הדירוג הוא סימולציה. המסחר חסום.</p>
 {x?.status==='ok'&&<p>תקופת המדידה <bdi dir="ltr">{x.entryDay} → {x.exitDay}</bdi> · פער בנקודות אחוז <bdi>SPY {num(x.excess?.SPY)} · QQQ {num(x.excess?.QQQ)}</bdi></p>}
 {e.roles.map((r,i)=><Line key={r.id} label={labels[i]} value={(r.stance??'')+' '+(r.supported===null?'אין בדיקה':r.supported?'יש אסמכתאות':'חסר ביסוס')}/>)}
 </details>
}
export default function Performance20({symbol}:{symbol:string}){
 const [data,set]=useState<Data|null>(null),[error,fail]=useState(false),[open,show]=useState(false),[h,setH]=useState(20)
 useEffect(()=>{
   if(!open||data)return
   const ctrl=new AbortController()
   fail(false)
   fetch('/api/performance20',{cache:'no-store',signal:ctrl.signal}).then(async r=>{
     if(!r.ok)throw Error()
     const d=await r.json() as Data & {trading_approved:boolean}
     if(d.trading_approved!==false||!d.report?.horizons||!Array.isArray(d.ledger?.entries)||!Array.isArray(d.ledger.summary)||!Array.isArray(d.ledger.roleStats))throw Error()
     if(!ctrl.signal.aborted)set(d)
   }).catch(()=>{if(!ctrl.signal.aborted)fail(true)})
   return ()=>ctrl.abort()
 },[open,data])
 const r=data?.report,p=r?.portfolio?.[h],l=data?.ledger,stock=data?.stocks?.[symbol],pair=l?.summary.find(x=>x.horizon===h)
 const decisions=l?.entries.filter(e=>e.symbol===symbol)??[]
 return <section dir="rtl" className="p20">
  <button className="p20-toggle" aria-expanded={open} onClick={()=>show(!open)}>ביצועים ויומן החלטות · <bdi>{symbol}</bdi><span>{open?'−':'+'}</span></button>
  {open&&(!r||!l?<p role="status">{error?'הנתונים לא זמינים כרגע. סגירה ופתיחה ינסו שוב.':'טוען נתוני ביצועים…'}</p>:<>
    <div className="p20-tabs">ימי מסחר {[5,20,60].map(k=><button key={k} aria-pressed={h===k} onClick={()=>setH(k)}>{k}</button>)}</div>
    <h4>בחירות טכניות · <bdi>{symbol}</bdi></h4>
    {!stock?<p role="status">אין נתוני ביצועים למניה הזו.</p>:stock.signals?<StatsBlock s={stock.horizons?.[h]}/>:<p>המניה לא דורגה ראשונה בסריקה ההיסטורית.</p>}
    {data?.benchmarkError&&<p>אירעה שגיאה בטעינת נתוני ההשוואה. מקף מציין פער שאינו זמין.</p>}
    <h4>החלטות מחקר · <bdi>{symbol}</bdi></h4>
    {decisions.length?decisions.map(e=><Decision key={e.day} entry={e} h={h}/>):<p>טרם נשמרה למניה החלטה עם מועד השלמה מאומת ביומן היומי.</p>}
    <details><summary>יומן המחקר · {l.entries.length} החלטות בכל המניות</summary>
     <p>עד 252 תדריכים אחרונים · {l.quiet} ימים שקטים · {l.excluded} רשומות נפסלו. המדידה עוקבת אחרי מחיר המניה גם כשההחלטה הייתה להמתין.</p>
     <p>הפער הממוצע בין הבחירה המשולבת לטכנית הוא <bdi>{num(pair?.meanSpreadPct??null)}</bdi> נקודות אחוז על פני {pair?.pairedCount??0} זוגות עם מועדים זהים.</p>
     {l.entries.map(e=><Decision key={e.day} entry={e} h={h}/>)}
     {!!l.entries.length&&<details><summary>ביסוס ועמדות לפי סוכן</summary>
     <p>רק עמדה מפורשת נכללת. התשואה היא של המניה לאחר הדוח, ללא ייחוס רווח לסוכן.</p>
     {l.roleStats.map((a,i)=><div key={a.id}><Line label={labels[i]+' · דוחות מבוססים'} value={a.supported+' / '+a.reports}/>
       {a.stances.filter(v=>v.horizon===h).map(v=><Line key={v.stance} label={v.stance} value={pct(v.meanPct)+' · n='+v.count}/>)}</div>)}</details>}
    </details>
    <details><summary>בדיקה היסטורית · 50 מניות</summary>
     <p><bdi dir="ltr">{r.start} → {r.end}</bdi> · {r.signals} בחירות · {r.quiet} ימים שקטים · {r.skipped} ימים שנפסלו</p>
     <StatsBlock s={r.horizons[h]}/>
     <h4>תשואה ממוצעת לפי טריגר</h4>
     {Object.entries(r.byTrigger??{}).map(([key,v])=><Line key={key} label={triggers[key]} value={v[h]?pct(v[h].meanPct)+' · n='+v[h].count:'—'}/>)}
     <h4>סימולציה עם החזקה אחת בכל רגע</h4>
     {p?.totalPct==null?<p>חסר רצף מחירים תקין לחישוב הסימולציה.</p>:<>
     <p className="p20-sample">החזקות שנסגרו · {p.trades}{p.open?' · החזקה פתוחה אחת משוערכת בסגירה האחרונה':''}</p>
     <small>במדגם קטן החזקה אחת יכולה להשפיע מאוד על התוצאה. תצפיות חופפות מהבדיקה למעלה אינן עסקאות נפרדות בסימולציה.</small>
     <Line label="תשואה מצטברת" value={pct(p.totalPct)}/><Line label="ירידה מרבית" value={pct(p.maxDrawdownPct)}/><Line label="Sharpe שנתי" value={num(p.sharpe)}/>
     <p>תשואת המזומן והריבית חסרת הסיכון הונחו כאפס.</p>
     <details><summary>פירוט ההחזקות בסימולציה</summary>
       {p.positions.map(v=><Line key={v.entryDay} label={v.symbol+' · '+v.entryDay+' / '+v.through+(v.closed?'':' · פתוחה')} value={pct(v.netPct)}/>)}
     </details></>}
    </details>
    <details><summary>שיטת החישוב ומגבלות</summary>
     <p>הבדיקה בוחרת בכל סגירה עד מניה אחת מההרכב הנוכחי של רשימת המעקב לפי הכללים הטכניים. 50 הימים הראשונים משמשים לחישוב הממוצע. החלונות עשויים לחפוף. יומן המחקר מציג רק דוחות שנשמרו בפועל.</p>
     <p>כניסה בפתיחה הבאה אחרי האות או השלמת הדוח, יציאה בסגירת היום ה־{h}. עלות משוערת של 0.05% בכל צד. השיא והשפל לפני עלויות. מחירי Alpaca SIP גולמיים ללא דיבידנדים או התאמות לפיצולים עלולים לעוות תוצאות. הרכב המניות הנוכחי עלול להטות את המדגם.</p>
    </details>
  </>)}
 </section>
}
