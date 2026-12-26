import { chartWindow, colors, ma } from "./ui/chartWindow.ts"

const encode = value => String(value ?? '').replace(/[&<>"']/g, c =>
  ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'})[c])

function cite(item) {
  const label = encode(typeof item === 'string' ? item : item?.title || item?.label || item?.url)
  if (!label) throw Error('missing evidence label')
  const url = item?.url ?? item?.source
  if (typeof url === 'string' && URL.canParse(url)) {
    const link = new URL(url)
    if (link.protocol === 'https:' && !link.username && !link.password)
      return `<a href="${encode(link.href)}" target="_blank" rel="noopener noreferrer">${label} <bdi>(${encode(link.host)})</bdi></a>`
  }
  return label
}

function chart(closes) {
  if (!Array.isArray(closes) || closes.length < 2 || !closes.every(v => Number.isFinite(v) && v > 0))
    return '<p>אין סדרת מחירים תקינה להצגת גרף.</p>'
  const {series,visible} = chartWindow(closes.map(close => ({close})), 90)
  const values = series.flat().filter(v => v !== null)
  if (!values.every(Number.isFinite)) throw Error('invalid chart')
  const hi = Math.max(...values), lo = Math.min(...values)
  const paths = [], labels = []
  for (const [k, row] of series.entries()) {
    if (row.at(-1) === null) continue
    const color = k === 0 ? '#67cafb' : colors[k-1]
    const name = k === 0 ? 'סגירה' : 'MA' + ma[k-1]
    const points = row.flatMap((v,i) => {
      const x = (i * 696 / (visible.length - 1) + 2).toFixed(2)
      const y = hi === lo ? 99 : (192 - (v - lo) * 186 / (hi - lo)).toFixed(2)
      return v === null ? [] : [x + ',' + y]
    })
    paths.push(`<polyline fill="none" stroke="${color}" stroke-width="${k===0?3:2}" points="${points.join(' ')}"/>`)
    labels.push(`<bdi style="color:${color}">${name} <bdi>${row.at(-1).toFixed(2)}</bdi></bdi>`)
  }
  return `<figure><figcaption>מחירי סגירה וממוצעים נעים · ${visible.length} ימי מסחר אחרונים</figcaption>
    <svg viewBox="0 0 700 198" role="img" aria-label="מחיר וממוצעים בסדר כרונולוגי משמאל לימין">${paths.join('')}</svg>
    <div class="key">${labels.join('')}</div></figure>`
}

const css = `
*{box-sizing:border-box}
body{margin:0;background:#091320;color:#e8eef8;font:17px/1.6 Arial,sans-serif;overflow-wrap:anywhere}
main{width:min(920px,92%);margin:2rem auto 6rem}
h1,h2,h3,p{margin:0 0 .6rem}
h1{font-size:clamp(2rem,6vw,3.25rem)}
h2{display:flex;justify-content:space-between;align-items:baseline;flex-wrap:wrap}
h3,small,figcaption{color:#b0c8df;font-size:1rem;font-weight:normal}
a{color:#86d8ff;text-underline-offset:.23em}
nav{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,240px),1fr));gap:.8rem;margin:1.2rem 0}
nav a,article{border:1px solid #294258;background:#101f30;border-radius:1rem;padding:clamp(.9rem,3vw,1.6rem)}
nav a{text-decoration:none}
nav b{font-size:1.25rem;display:block}
nav span{display:block;color:#e8eef8;margin-top:.5rem}
article{margin:1.5rem 0;scroll-margin:1rem}
article:target,a:focus-visible,nav a:hover{outline:2px solid #83dfcb}
figure{background:#07101c;border-radius:.75rem;margin:1.2rem 0;padding:.85rem}
svg{display:block;width:100%;margin:.7rem 0}
.key{display:flex;flex-wrap:wrap;gap:.3rem 1.1rem;font-size:.92rem}
aside{color:#f9cc81;margin:.6rem 0}
ul{margin:.3rem 0 1.2rem;padding-inline-start:1.4rem}
`

function evidenceRow(item) {
  const ref = item?.id ? `<bdi>[${encode(item.id)}]</bdi> ` : ''
  const value = item?.value == null ? '' : ` · <bdi>${encode(item.value)} ${encode(item.unit)}</bdi>`
  const origin = item?.source?.startsWith('https:') ? '' : item?.source
  const meta = [origin, item?.day, item?.period && 'תקופה עד ' + item.period, item?.expression].filter(Boolean)
  return `<li>${ref}${cite(item)}${value}<br><small>${meta.map(v => '<bdi>'+encode(v)+'</bdi>').join(' · ')}</small></li>`
}
function section({symbol, role, summary, closes, evidence = [], smartMoney, trace = [], limitations = []}, date) {
  return `<article id="stock-${symbol}" tabindex="-1">
    <h2><bdi>${symbol}</bdi> <small>${encode(role)} · <bdi>${date}</bdi></small></h2>
    <p dir="auto">${encode(summary)}</p>
    ${limitations.map(x=>`<aside>${encode(x)}</aside>`).join('')}
    ${chart(closes)}
    <h3>ראיות ומקורות</h3>
    ${evidence.length ? '<ul>'+evidence.map(evidenceRow).join('')+'</ul>' : '<p>אין ראיות להצגה.</p>'}
    ${trace.length ? `<details><summary>מהלך המחקר · ${trace.length} צעדים</summary>
      <ol>${trace.map(t=>`<li><bdi>${encode(t.agent || t.name)}</bdi> · ${encode(t.reason)}
      ${t.task ? '<br>'+encode(t.task) : ''}</li>`).join('')}</ol></details>` : ''}
    ${smartMoney ? `<h3>Smart Money · מידע משלים בלבד</h3><p>${encode(smartMoney)}</p>` : ''}
    <a href="#morning">חזרה לתדריך</a>
  </article>`
}

export function renderBrief({date, reports, warnings = [], scanned}) {
  if (typeof date !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(date) || !Number.isFinite(Date.parse(date)) ||
      new Date(date).toISOString().slice(0,10) !== date) throw Error('invalid date')
  if (!Array.isArray(reports) || !reports.length ||
      new Set(reports.map(r=>r.symbol)).size !== reports.length ||
      !reports.every(r => typeof r.symbol === 'string' && /^[A-Z][A-Z0-9.-]{0,14}$/.test(r.symbol) &&
        (r.day == null || r.day === date) && typeof r.summary === 'string' && r.summary.trim()))
    throw Error('invalid reports')
  const cards = reports.map(({symbol,role,summary}) => {
    const copy = summary.length > 105 ? summary.slice(0,105)+'…' : summary
    return `<a href="#stock-${symbol}"><b><bdi>${symbol}</bdi></b> <small>${encode(role)}</small>
      <span dir="auto">${encode(copy)}</span></a>`
  })
  return `<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
    <title>תדריך הבוקר · ${date}</title><style>${css}</style></head>
    <body><main id="morning"><bdi>TradingAgents · DEV · ${date}</bdi><h1>תדריך הבוקר</h1>
    <p>${Number.isSafeInteger(scanned) && scanned >= reports.length ? 'נסרקו '+scanned+' מניות · ' : ''}${reports.length} דוחות מחקר · מחירים גולמיים · ללא אישור מסחר</p>
    ${warnings.map(w=>`<aside>${encode(w)}</aside>`).join('')}
    <nav aria-label="דוחות לפי מניה">${cards.join('')}</nav>
    ${reports.map(r=>section(r,date)).join('')}
    </main></body></html>`
}
