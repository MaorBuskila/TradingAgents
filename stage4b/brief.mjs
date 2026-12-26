// Private report. Only validated Dev records should be passed in.
// No fetching, ranking or model calls are performed in this renderer.
import assert from 'node:assert/strict'
import {page} from '../stage4a/ui.mjs'

const dateFmt=new Intl.DateTimeFormat('he-IL',{timeZone:'Asia/Jerusalem',day:'2-digit',month:'2-digit',year:'numeric'})
const timeFmt=new Intl.DateTimeFormat('he-IL',{timeZone:'Asia/Jerusalem',hour:'2-digit',minute:'2-digit',hourCycle:'h23'})
function stamp(value){
  const d=new Date(value)
  assert(Number.isFinite(d.getTime()),'invalid timestamp')
  return '<bdi dir="ltr">'+dateFmt.format(d)+(String(value).length===10?'':' · '+timeFmt.format(d))+'</bdi>'
}
const escape=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
function excerpt(text){
  assert(typeof text==='string'&&text.trim(),'missing synthesis')
  const plain=text.replace(/\[e\d+\]/g,'').trim()
  const parts=plain.split(/(?<=[.!?])\s+/u)
  const summary=parts.slice(0,2).join(' ')
  return escape(summary.length<=210?summary:summary.slice(0,207).replace(/\s+\S*$/u,'')+'…')
}

const style=`
#brief{margin:20px 0 26px}
#brief h1{font-size:clamp(1.75rem,4vw,2.5rem);line-height:1.25}
#brief .meta{display:flex;flex-wrap:wrap;gap:4px 18px;font-size:.88rem;color:#afc4db}
#brief .summary{margin:14px 0;padding:12px 16px;background:#102b35;border-inline-start:3px solid #70e2d1;border-radius:6px}
#brief .entry{display:grid;grid-template-columns:112px 94px minmax(0,1fr) 84px;gap:14px;align-items:center;
 border-bottom:1px solid #263a52;padding:12px 8px;color:inherit;text-decoration:none}
#brief .entry:hover,#brief .entry:focus-visible{background:#122438}
#brief .group{font-size:.88rem;color:#b8cde3}
#brief .name{display:flex;flex-direction:column;align-items:flex-start;gap:1px}
#brief .name bdi{font-size:1.12rem;letter-spacing:.03em}
#brief .link{color:#70e2d1;font-size:.9rem;text-align:end}
#brief .note{font-size:.9rem;color:#c2d4e6;margin-top:12px}
#detail{scroll-margin-top:12px}
@media(max-width:770px){
 #brief .entry{grid-template-columns:auto 1fr auto;gap:6px 12px;padding:12px 3px}
 #brief .name{flex-direction:row;align-items:center;gap:8px;grid-column:1;grid-row:1}
 #brief .group{grid-column:2;grid-row:1}
 #brief .entry .text{grid-column:1/-1;grid-row:2}
 #brief .link{grid-column:3;grid-row:1}
}
`
export function brief(model,holdings,meta={}){
  const {day,ranked,reports,selected=reports.map(r=>r.symbol)}=model
  assert(ranked.length===50&&new Set(ranked.map(r=>r.symbol)).size===50,'incomplete scan')
  assert(ranked.every(r=>r.day===day&&Number.isFinite(r.metrics.changePct)),'mixed or missing prices')
  assert(reports.length===5&&new Set(selected).size===5&&selected.length===5,'expected five reports')
  const owned=new Set(holdings)
  let credits=0
  const lines=selected.map((s,i)=>{
    const item=reports.find(r=>r.symbol===s)
    const row=ranked.find(r=>r.symbol===s)
    assert(/^[A-Z]{1,6}$/.test(s)&&row&&item?.day===day&&item.report.symbol===s&&item.report.day===day,'report mismatch')
    if(i<4)assert.equal(owned.has(s),i<2,'invalid 2+2 selection')
    const {ai_credits:ai,data_credits:data}=item.report.usage
    assert(ai===0&&data===0,'unexpected provider cost')
    credits+=ai+data
    const label=i<2?'בתיק':i<4?'מחוץ לתיק':owned.has(s)?'מעקב מתחלף · בתיק':'מעקב מתחלף'
    const move=row.metrics.changePct
    return `<a class="entry" href="#${s}"><span class="group">${label}</span>
      <span class="name"><bdi>${s}</bdi><small dir="ltr">${move>0?'+':''}${move.toFixed(2)}%</small></span>
      <span class="text">${excerpt(item.summary)}</span><span class="link">לדוח ←</span></a>`
  }).join('')
  const up=ranked.filter(r=>r.metrics.changePct>0).length
  const down=ranked.filter(r=>r.metrics.changePct<0).length
  const flat=ranked.length-up-down
  const info=[
    'מחירי סגירה ל־'+stamp(day),
    meta.refreshedAt&&'בדיקת נתוני Dev ב־'+stamp(meta.refreshedAt),
    meta.portfolioAsOf&&'תמונת תיק מ־'+stamp(meta.portfolioAsOf),
    'קרדיטים לספקים · '+credits
  ].filter(Boolean).map(t=>'<span>'+t+'</span>').join('')
  const generated=meta.generatedAt?'הופק ב־'+stamp(meta.generatedAt)+' · שעון ישראל':''
  const freshness=meta.reused===true?'חמשת הדוחות נשמרו קודם לאותו יום מסחר. לא הופעל מחקר נוסף.':
    meta.reused===false?'חמישה דוחות הושלמו בהרצה זו.':'מופיעים חמישה דוחות ליום המסחר המוצג.'
  const summary=`<div id="brief"><div class="line"><h1>תדריך בוקר</h1><small>${generated}</small></div>
    <div class="meta">${info}</div>
    <p class="summary">מתוך 50 המניות בסריקה, <b>${up}</b> עלו ו־<b>${down}</b> ירדו${flat?' ו־'+flat+' נותרו ללא שינוי':''}. ${freshness}</p>
    ${lines}
    <p class="note">האחוז לצד כל סימול מציג את השינוי לעומת יום המסחר הקודם. המחירים גולמיים. פירוט החישובים, המקורות והמגבלות מופיע בדוח של כל מניה.</p>
    </div><h2>סריקת המניות</h2>`
  const html=page(model)
  assert(html.includes('<h1>מחקר יומי</h1>')&&html.includes('filter()\nroute()'),'unrecognized Dev template')
  return html.replace('מחקר יומי ב־Dev','תדריך בוקר ב־Dev')
    .replace('</style>',style+'</style>')
    .replace('<h1>מחקר יומי</h1>',()=>summary)
    .replace('filter()\nroute()',`filter()
route()
$('brief').onclick=event=>{
  const link=event.target.closest('a.entry')
  if(!link||event.ctrlKey||event.metaKey||event.shiftKey||event.altKey)return
  event.preventDefault()
  const symbol=link.hash.slice(1)
  if(!full.has(symbol))return
  if(location.hash!==link.hash)location.hash=symbol
  show(symbol)
  $('detail').focus({preventScroll:true})
  $('detail').scrollIntoView({block:'start'})
}`)
}
