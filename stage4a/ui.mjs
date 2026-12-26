// Private Dev export. Reuses Stage 3's ranked metrics and host evidence format.
// No requests, credentials or browser-side research actions.
export function page({day,ranked,reports}) {
  const data=JSON.stringify({day,ranked,reports}).replaceAll('<','\\u003c')
  return `<!doctype html>
<html lang="he" dir="rtl"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>TradingAgents · מחקר יומי ב־Dev</title>
<style>
*{box-sizing:border-box}body{margin:auto;max-width:1190px;padding:24px;color:#edf4fc;background:#0b1420;font:16px/1.55 system-ui;overflow-wrap:anywhere}
header,.line,nav,button{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
header{padding-bottom:15px;border-bottom:1px solid #304255}header strong,a,.accent{color:#70e2d1}
h1,h2,h3,p{margin:6px 0}h1{font-size:1.7rem}h2{font-size:1.4rem}h3{font-size:1.08rem}
small,.muted,summary{color:#afc4db}small{font-size:.89rem}bdi,b{font-variant-numeric:tabular-nums}
button,input{background:#132338;color:inherit;font:inherit;border:1px solid #334860;border-radius:9px;padding:9px 12px;min-height:44px}
button,summary,label{cursor:pointer}button[aria-pressed=true],button:hover{background:#173641;border-color:#70e2d1}
:focus-visible{outline:3px solid #a2ceff;outline-offset:2px}
#leaders{display:grid;grid-template-columns:repeat(auto-fit,minmax(115px,1fr));gap:8px;margin:12px 0 20px}
main{display:grid;grid-template-columns:300px minmax(0,1fr);align-items:start;gap:16px}
aside,article{min-width:0;padding:18px;background:#111f30;border-radius:14px;border:1px solid #27394e}
#search{width:100%}#only{min-height:auto;accent-color:#70e2d1}
nav{margin:10px 0}#stocks{display:grid;gap:5px;max-height:68vh;overflow:auto;padding:4px}
#stocks button{direction:ltr}#title{font-size:1.7rem}
#metrics,#averages{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px;margin:14px 0}
#metrics div,#averages div{padding:9px;background:#0b1726;border-radius:8px}
#metrics b,#averages b{display:block;text-align:right}#summary,li{white-space:pre-wrap}#summary{line-height:1.8}
details,section{border-top:1px solid #34465b;margin-top:14px;padding-top:12px}
ul,ol{padding-inline-start:22px}li{margin-bottom:9px}
@media(max-width:770px){body,aside,article{padding:12px}main{grid-template-columns:minmax(0,1fr)}
#stocks{max-height:130px;grid-template-columns:repeat(2,minmax(0,1fr))}#stocks button{padding:6px}
#leaders{grid-template-columns:repeat(3,minmax(0,1fr))}#leaders button{padding:7px}
#metrics,#averages{grid-template-columns:repeat(2,minmax(0,1fr))}}
</style>
<header><strong dir="ltr">TradingAgents · DEV</strong><span id="date"></span></header>
<h1>מחקר יומי</h1><p id="count" class="muted"></p>
<div id="leaders" aria-label="מניות עם דוח מלא"></div>
<main>
<aside><input type="search" id="search" dir="ltr" placeholder="NVDA" aria-label="חיפוש לפי סימול">
<nav><label><input type="checkbox" id="only"> דוחות מלאים בלבד</label><small id="matches" aria-live="polite"></small></nav>
<div id="stocks"></div></aside>
<article id="detail" tabindex="-1">
<div class="line"><h2 id="title" dir="ltr"></h2><strong id="status" class="accent"></strong></div>
<div id="metrics"></div>
<p id="why" class="muted"></p>
<details><summary>ממוצעים נעים ומדדים נוספים</summary><div id="averages"></div><p id="more"></p></details>
<section id="report"><h3>מסקנת המחקר</h3><p id="summary"></p>
<h3>מקורות</h3><ul id="sources"></ul>
<details open><summary>ראיות וחישובים</summary><ul id="evidence"></ul></details>
<details><summary>בחירת כלים ושאלות למומחים</summary><ol id="trace"></ol></details>
<p id="limits" class="muted"></p></section>
<section class="muted">נתוני סיום יום גולמיים בדולרים. מחירי הסגירה וההתאמות לא אומתו. התצוגה מיועדת למחקר בלבד.</section>
</article></main>
<script type="application/json" id="model">${data}</script>
<script>
const {day,ranked,reports}=JSON.parse(document.getElementById('model').textContent)
const $=id=>document.getElementById(id)
const rows=new Map(ranked.map(row=>[row.symbol,row]))
const full=new Map(reports.map(r=>[r.symbol,r]))
const add=(parent,tag,value)=>{
  const node=document.createElement(tag)
  node.textContent=value
  parent.append(node)
  return node
}
const num=n=>Number.isFinite(n)?n.toFixed(2):'—'
const pct=n=>Number.isFinite(n)?(n>0?'+':'')+num(n)+'%':'—'
const why=new Map(Object.entries({'price-move':'שינוי מחיר חריג','volume-spike':'מחזור גבוה',breakout:'פריצה למעלה',breakdown:'שבירת תמיכה','rsi-extreme':'RSI קיצוני','macd-cross':'חציית MACD',filing:'דיווח',news:'חדשות'}))
let selected
function button(parent,symbol){
  const b=add(parent,'button','')
  b.dataset.symbol=symbol
  b.setAttribute('aria-pressed',String(symbol===selected))
  add(b,'bdi',symbol)
  const move=rows.get(symbol).metrics.changePct
  add(b,'small',pct(move)).dir='ltr'
  b.onclick=()=>{
    if(location.hash!=='#'+symbol)location.hash=symbol
    show(symbol)
    if(matchMedia('(max-width:770px)').matches)$('detail').scrollIntoView()
  }
}
function filter(){
  const q=$('search').value.trim().toUpperCase()
  $('stocks').replaceChildren()
  for(const s of rows.keys())if(s.includes(q)&&(!$('only').checked||full.has(s)))button($('stocks'),s)
  const n=$('stocks').childElementCount
  $('matches').textContent=n?n+' מניות':'אין תוצאות'
}
function metric(id,label,value,color){
  const item=add($(id),'div','')
  add(item,'small',label)
  const b=add(item,'b',value)
  b.dir='ltr'
  if(color)b.style.color=color
}
function show(symbol){
  if(!rows.has(symbol))return
  selected=symbol
  for(const b of document.querySelectorAll('button[data-symbol]'))b.setAttribute('aria-pressed',String(b.dataset.symbol===symbol))
  const {metrics:m,reasons,score}=rows.get(symbol)
  const record=full.get(symbol)
  $('title').textContent=symbol
  $('status').textContent=record?'דוח מלא':'סריקה טכנית בלבד'
  for(const id of ['metrics','averages','summary','limits','sources','evidence','trace'])$(id).replaceChildren()
  metric('metrics','סגירה',num(m.close)+' USD')
  metric('metrics','שינוי יומי',pct(m.changePct))
  metric('metrics','יחס מחזור',num(m.volumeRatio)+'×')
  metric('metrics','ציון עדיפות',score)
  $('why').textContent=reasons.map(r=>why.get(r)||r).join(' · ')
  for(const [n,color] of [[20,'white'],[50,'#69db87'],[100,'orange'],[200,'#ff7373']])metric('averages','MA '+n,num(m['ma'+n]),color)
  $('more').textContent='RSI '+num(m.rsi)+' · MACD '+num(m.macd)+' · פער מחציון הסריקה ב־20 ימים '+num(m.relative20)+' נקודות אחוז'
  $('report').hidden=!record
  if(!record)return
  const r=record.report
  $('summary').textContent=record.summary||r.summary
  for(const url of new Set(record.sources)){
    let u
    try{u=new URL(url)}catch{continue}
    if(u.protocol!=='https:'||u.username||u.password)continue
    const a=add(add($('sources'),'li',''),'a',u.hostname)
    a.href=u.href
    a.target='_blank'
    a.rel='noopener noreferrer'
  }
  for(const e of r.evidence){
    const li=add($('evidence'),'li','')
    add(li,'bdi','['+e.id+'] '+e.label+' · '+(typeof e.value==='number'?num(e.value):e.value)+' '+(e.unit||''))
    add(li,'br','')
    add(li,'small',[e.expression,e.day,e.source].filter(Boolean).join(' · ')).dir='auto'
  }
  for(const t of r.trace)add($('trace'),'li',[t.name,t.agent,t.reason,t.task].filter(Boolean).join(' · ')).dir='auto'
  $('limits').textContent=(r.limitations||[]).join(' · ')
}
$('date').textContent='יום מסחר '+day
$('count').textContent=rows.size+' מניות נסרקו · '+full.size+' דוחות מלאים זמינים'
for(const symbol of full.keys())button($('leaders'),symbol)
$('search').oninput=filter
$('only').onchange=filter
function route(){const s=location.hash.slice(1);show(rows.has(s)?s:full.keys().next().value||ranked[0].symbol)}
window.addEventListener('hashchange',route)
filter()
route()
</script></html>`
}
