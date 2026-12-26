import {page} from '../../stage1/ui/page.mjs'

// Reuse the lab theme only. No Stage 1 network calls, polling or hard-coded ticker.
const theme = page.match(/<style>([\s\S]+?)<\/style>/)?.[1]
if (!theme) throw Error('Missing lab stylesheet')
export const escape = text => String(text ?? '—').replaceAll('&','&amp;').replaceAll('<','&lt;')
  .replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;')
const bdi = text => '<bdi>' + escape(text) + '</bdi>'
const amount = new Intl.NumberFormat('en-US', {maximumFractionDigits:4})
function source(value) {
  try {
    const url = new URL(value)
    if (url.protocol === 'https:' && !url.username && !url.password)
      return `<a target="_blank" rel="noopener noreferrer" href="${escape(url.href)}">${bdi(url.hostname)} ↗</a>`
  } catch { /* Named archives are text. */ }
  return bdi(value)
}

export function displayable(r) {
  return r.trading_approved === false && typeof r.summary === 'string' && r.summary.trim() &&
    Array.isArray(r.evidence) && r.evidence.length > 0 &&
    r.evidence.every(e => e?.source && e.id && (!e.symbol || e.symbol === r.symbol))
}

function stock(r, symbols, lab) {
  const nav = symbols.map(s => `<a href="#stock-${s}" ${s===r.symbol?'aria-current="page"':''}>${s}</a>`).join('')
  const header = `<header><strong dir="ltr">TradingAgents <span class="accent">/ 02</span></strong>
    ${lab ? '<a href="#overview">כל המניות</a>' : ''}
    <nav dir="ltr" aria-label="בחירת מניה">${nav}</nav></header>
    <div class="row"><h1 dir="ltr">${r.symbol}</h1><small>${r.mode==='host'?'מחקר עם מארח':'שחזור מדדים'} · ${bdi(r.day)}</small></div>`
  const start = `<div class="stock" id="stock-${r.symbol}" tabindex="-1">${header}`
  if (!displayable(r))
    return start + '<aside>אין דוח עם ראיות זמינות להצגה.</aside></div>'

  const facts = r.evidence.map(e => `<li>
    <div class="row"><b>${bdi(e.label)}</b><strong dir="auto">${escape(Number.isFinite(e.value)?amount.format(e.value):e.value)} ${escape(e.unit ?? '')}</strong></div>
    <small>${bdi(e.id)} · ${bdi(e.day)} · ${source(e.source)}</small>
    </li>`).join('')
  const trace = (r.trace || []).map(t => `<details><summary>${bdi(t.name)}</summary><p dir="auto">${escape(t.reason)}</p>${t.agent?'<p>'+bdi(t.agent)+' · '+bdi(t.task)+'</p>':''}</details>`).join('')
  const limits = (r.limitations || []).map(l => '<li dir="auto">'+escape(l)+'</li>').join('')
  return `${start}
    ${r.mode==='metrics'?'<aside>חישוב קבוע של מדדים. השאלה משמשת ככותרת בלבד.</aside>':''}
    ${r.flags?.includes('unconfirmed_close')?'<aside>מחיר הסגירה טרם אומת כסופי.</aside>':''}
    <article><h2 dir="auto">${escape(r.question)}</h2><div dir="auto">${escape(r.summary)}</div></article>
    <div class="grid"><section><h2>נתונים ומקורות</h2><ul class="facts">${facts}</ul></section>
    <section><h2>מגבלות המחקר</h2><ul>${limits || '<li>לא צוינו מגבלות</li>'}</ul>
    <h2>כלים שנבחרו</h2>${trace || '<small>אין תיעוד לבחירת כלים</small>'}</section></div>
    <footer class="info">קרדיטים לספקי נתונים ${bdi(r.usage?.data_credits)} · קרדיטים לספקי AI ${bdi(r.usage?.ai_credits)} · מחקר בלבד, ללא אישור מסחר</footer></div>`
}

export function render(reports) {
  return documentHTML(reports)
}

export function documentHTML(reports, overview = '', styles = '') {
  const symbols = reports.map(r=>r.symbol)
  if (symbols.some(s => typeof s !== 'string' || !/^[A-Z][A-Z0-9.-]{0,11}$/.test(s)) ||
      new Set(symbols).size !== symbols.length) throw Error('Invalid or repeated symbol')
  return `<!doctype html><html dir="rtl" lang="he"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
    <title>TradingAgents · מחקר מניות</title>
    <style>${theme}
    .stock{display:none;padding-top:12px}
    .stock:target,main:not(:has(.stock:target)) .stock:first-child{display:block}
    header{margin-bottom:20px}nav{gap:6px}nav a{padding:10px;text-decoration:none;font-weight:bold;border-radius:8px}
    a[aria-current]{background:var(--mint);color:var(--paper)}
    .facts{list-style:none;padding:0}.facts li{padding:10px 0;border-bottom:1px solid var(--line)}
    .facts strong{color:var(--mint)}.facts .row{gap:4px 12px}
    article div{white-space:pre-wrap}section ul+h2{margin-top:24px}
    @media(max-width:460px){nav a{padding:10px 6px;font-size:14px}nav{gap:2px}}
    @media print{.stock{display:block;break-before:page}nav{display:none}}
    ${styles}</style></head><body><main>${overview}${reports.map(r=>stock(r,symbols,Boolean(overview))).join('') || (overview?'':'<aside>אין דוחות להצגה.</aside>')}</main></body></html>`
}
