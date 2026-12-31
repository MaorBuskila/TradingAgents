// Local Dev view. Treat both user questions and returned research as plain text.
export function page(){
return `<!doctype html><html lang="he" dir="rtl">
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>TradingAgents · תדריך הבוקר</title>
<style>
*{box-sizing:border-box}body{margin:auto;padding:20px;max-width:1060px;background:#101924;color:#eef5fe;font:16px/1.55 system-ui;overflow-wrap:anywhere}
header,.line{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
h1,h2,p{margin:6px 0}h1{font-size:1.65rem}h2{font-size:1.18rem}
small,.muted{color:#aebfd2}strong{color:#74e4cd}button,textarea,select{font:inherit;border:1px solid #405671;border-radius:10px;color:inherit;background:#1a2a40;padding:9px;min-height:44px}
button,select{cursor:pointer}button:hover,button[aria-pressed=true]{border-color:#74e4cd}button:disabled{opacity:.55}
main,#leaders{display:grid;gap:14px;margin:16px 0;grid-template-columns:repeat(3,minmax(0,1fr))}
main{grid-template-columns:minmax(0,4fr) minmax(0,5fr)}
section{background:#162436;padding:18px;border-radius:14px}
#leaders button{text-align:start}#leaders small{display:block;margin-top:6px}
textarea{width:100%;margin:10px 0;resize:vertical}form button{background:#74e4cd;color:#101924;font-weight:bold}
article{border-top:1px solid #405671;padding:12px 0;margin-top:12px}article p{white-space:pre-wrap}
#facts{margin:12px 0}#facts .line{padding:4px 0}
@media(max-width:680px){main,#leaders{grid-template-columns:100%}body{padding:12px}#leaders{gap:7px}}
</style>
<header><strong dir="ltr">TradingAgents · DEV</strong><button id="reload">רענון</button></header>
<h1>תדריך הבוקר</h1><p id="asof" class="muted"></p>
<p role="alert" id="error"></p>
<h2>עדיפות למחקר לפי הסריקה</h2><div id="leaders"></div>
<main><div><section>
<div class="line"><label for="symbol">בחירת מניה</label><select id="symbol" dir="ltr"></select></div>
<div id="facts"></div><p id="why"></p>
<form><label for="question">מה לבדוק במניה?</label>
<textarea id="question" rows="3" maxlength="500" required></textarea>
<button disabled>שליחה למחקר</button><p id="status" role="status"></p></form>
</section></div><section><h2 id="title">היסטוריית מחקר</h2><div id="history"></div></section></main>
<script>
const $=id=>document.getElementById(id), pick=$('symbol'), form=document.querySelector('form')
const add=(parent,tag,value,cls='')=>{
 const el=document.createElement(tag)
 el.textContent=value
 el.className=cls
 parent.append(el)
 return el
}
let data,busy=false
function num(n,suffix=''){return Number.isFinite(n)?n.toFixed(2)+suffix:'—'}
function show(){
 const sym=pick.value, stock=data.ranked.find(r=>r.symbol===sym)
 $('facts').replaceChildren()
 $('history').replaceChildren()
 $('why').textContent=''
 $('title').textContent='היסטוריית מחקר · '+sym
 form.querySelector('button').disabled=!stock||$('question').readOnly
 if(!stock)return
 for(const b of $('leaders').children)b.setAttribute('aria-pressed',String(b.dataset.sym===sym))
 const m=stock.metrics
 for(const [label,v] of [['מחיר סגירה',num(m.close,' USD')],['שינוי יומי',num(m.changePct,'%')],['יחס מחזור',num(m.volumeRatio,'×')],['RSI',num(m.rsi)],['MACD',num(m.macd)],['פער מחציון 50 המניות ב־20 ימים (נקודות אחוז)',num(m.relative20)],['ציון עדיפות',num(stock.score)]]){
  const line=add($('facts'),'div','','line')
  add(line,'span',label)
  add(line,'b',v).dir='ltr'
 }
 for(const [n,color] of [[20,'white'],[50,'#69db87'],[100,'orange'],[200,'#ff7373']]){
  const line=add($('facts'),'div','','line')
  add(line,'span','ממוצע '+n)
  const val=add(line,'b',num(m['ma'+n],' USD'))
  val.dir='ltr'
  val.style.color=color
 }
 $('why').textContent=stock.reasons.join(' · ')
 if(data.coverage){
  const item=data.coverage.find(x=>x.symbol===sym)
  form.hidden=!data.history[sym]
  add($('facts'),'p',item.title+' · '+item.period)
  for(const [label,url] of [['דיווח SEC',item.secUrl],['הודעת חברה',item.newsUrl]]){
   const a=add($('facts'),'a',label)
   a.href=url
   a.style.cssText='color:#74e4cd;margin-inline-end:14px'
   a.target='_blank'
   a.rel='noopener noreferrer'
  }
 }
 const reports=data.history[sym]||[]
 if(!reports.length)add($('history'),'p','אין עדיין דוחות למניה זו','muted')
 for(const r of reports){
  const a=add($('history'),'article','')
  add(a,'small',r.day)
  add(a,'div',r.question).dir='auto'
  add(a,'p',r.summary).dir='auto'
  if(Number.isFinite(r.previousClose))add(a,'p','סגירה קודמת '+num(r.previousClose,' USD'),'muted')
  add(a,'small',r.source).dir='auto'
  if(r.links)for(const e of r.evidence){
    add(a,'p','['+e.id+'] '+e.label+' · '+(typeof e.value==='number'?num(e.value)+' '+e.unit:e.value)).dir='auto'
  }
 }
}
async function refresh(){
 if(busy)return
 busy=true
 try{
  const response=await fetch('/api',{cache:'no-store'})
  if(!response.ok)throw Error()
  data=await response.json()
  const old=pick.value
  pick.replaceChildren()
  for(const r of data.ranked)pick.add(new Option(r.symbol,r.symbol))
  if(data.ranked.some(r=>r.symbol===old))pick.value=old
  $('asof').textContent=data.ranked.length+' מניות · '+[...new Set(data.ranked.map(r=>r.day))].join(' / ')+' · נתוני Dev שמורים'
  $('leaders').replaceChildren()
  for(const r of data.ranked.slice(0,3)){
   const b=add($('leaders'),'button','')
   b.dataset.sym=r.symbol
   add(b,'strong',r.symbol)
   add(b,'bdi',' '+num(r.metrics.changePct,'%')).dir='ltr'
   add(b,'small',r.reasons.join(' · ')||'ציון '+num(r.score))
   b.onclick=()=>{pick.value=r.symbol;show();pick.focus()}
  }
  show()
  $('error').textContent=''
 }catch{$('error').textContent='הרענון נכשל. ייתכן שהמידע המוצג אינו עדכני.'}
 finally{busy=false}
}
pick.onchange=show
$('reload').onclick=refresh
form.onsubmit=async event=>{
 event.preventDefault()
 const symbol=pick.value,question=$('question').value.trim()
 if(!question||!symbol)return
 const send=form.querySelector('button')
 send.disabled=true
 $('question').readOnly=true
 try{
  const result=await fetch('/ask',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({symbol,question})})
  if(result.status!==202)throw Error()
  $('status').textContent='הבקשה עבור '+symbol+' התקבלה לתור. ניתן לרענן כדי לבדוק אם הדוח מוכן.'
  form.reset()
  await refresh()
 }catch{$('status').textContent='לא התקבל אישור לשליחה. בדקו את היסטוריית המחקר לפני ניסיון נוסף.'}
 finally{send.disabled=false;$('question').readOnly=false}
}
refresh()
</script></html>`
}
