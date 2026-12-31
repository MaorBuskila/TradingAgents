import {readFileSync,writeFileSync,readdirSync} from 'node:fs'
import {join} from 'node:path'
import assert from 'node:assert/strict'
const [dir,out]=process.argv.slice(2)
const dates=readdirSync(dir).filter(s=>/^\d{4}-\d\d-\d\d$/.test(s)).sort()
const pages=dates.map(d=>readFileSync(join(dir,d,'brief.html'),'utf8'))
const data=pages.map(p=>JSON.parse(p.split('id="model">')[1].split('</script>')[0]))
const selected=data.map(x=>x.reports.map(r=>r.symbol))
assert(data.every((d,i)=>d.day===dates[i]&&d.ranked.length===50&&d.reports.length===5))
const count=data.flatMap(d=>d.reports).reduce((n,r)=>n+r.report.trace.length,0)
const rows=selected.map((s,i)=>`<tr><td><button data-day="${i}">${dates[i]}</button></td><td>${s.slice(0,2).join(' · ')}</td><td>${s.slice(2,4).join(' · ')}</td><td>${s[4]}</td></tr>`).join('')
writeFileSync(out,`<!doctype html><html lang="he" dir="rtl"><meta charset=utf-8><meta name="viewport" content="width=device-width,initial-scale=1"><title>TradingAgents · רציפות מחקר</title>
<style>
*{box-sizing:border-box}body{background:#08111d;color:#eff6ff;font:16px/1.5 system-ui;margin:0}main{margin:auto;max-width:1120px;padding:1rem}h1{font-size:clamp(22px,4vw,34px);margin:.4em 0}p{color:#bfd2e6;margin:.55em 0}b{color:#8fefdc}table{width:100%;border-collapse:collapse;text-align:center;background:#102033;border-radius:10px;overflow:hidden}th,td{padding:10px 3px;border-bottom:1px solid #33445a}td{direction:ltr}th{font-weight:500;color:#becfe2}button{color:#92e9de;font:inherit;cursor:pointer;border:1px solid #42787d;border-radius:8px;background:none;padding:.5rem}tr.active{background:#164145}tr.active button{color:white;background:#1a5957}iframe{display:block;width:100%;height:86vh;border:0} @media(max-width:560px){table{font-size:12px}button{padding:8px 3px}main{padding:10px}}
</style><main>
<b dir="ltr">TradingAgents / DEV · 4B</b>
<h1>רציפות מחקר בין ימי מסחר</h1>
<p>בכל יום נסרקו 50 מניות ונבחרו חמש למחקר. בסך הכול הופקו ${dates.length*5} דוחות על ${new Set(selected.flat()).size} מניות, ב־${count} צעדי מנוע.</p>
<table><thead><tr><th>יום מסחר</th><th>בתיק</th><th>מחוץ לתיק</th><th>מתחלפת</th></tr></thead><tbody>${rows}</tbody></table>
<p>לחצו על תאריך להצגת התדריך והראיות. בכל יום המחקר נשען על 300 נרות עד תאריך הסגירה ועל דיווחים שפורסמו קודם לכן. התיק מבוסס על תמונה שמורה מ־22 בדצמבר. נתוני המחיר גולמיים.</p>
</main><iframe title="תדריך יום המסחר" sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox"></iframe>
<script type="application/json" id="days">${JSON.stringify(pages).replaceAll('<','\\u003c')}</script>
<script>
const pages=JSON.parse(document.querySelector('#days').textContent)
const buttons=[...document.querySelectorAll('button')]
function show(i){for(const [k,b] of buttons.entries()){b.setAttribute('aria-pressed',i===k);b.closest('tr').classList.toggle('active',i===k)}document.querySelector('iframe').srcdoc=pages[i]}
buttons.forEach((b,i)=>b.onclick=()=>show(i))
show(pages.length-1)
</script></html>`,{mode:0o600})
