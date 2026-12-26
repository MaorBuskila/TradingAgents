import {documentHTML, displayable, escape} from './render.mjs'

const styles = `
.stock section ul:not(.facts){padding-inline:1.4rem;list-style-position:inside}
main:has(.stock:target) #overview{display:none}
#overview h1{margin:24px 0 8px}
#overview p{color:var(--light);margin-bottom:24px}
.report{display:grid;grid-template-columns:105px minmax(0,1fr) 118px;align-items:center;
 gap:14px;padding:18px 10px;border-block-start:1px solid var(--line);text-decoration:none}
.report b{font-size:24px;text-align:right;letter-spacing:.5px}
.report span{font-size:18px;color:white}
.report small{text-align:left}
a.report:hover,a.report:focus-visible{background:#10252a}
a.report:hover span,a.report:focus-visible span{text-decoration:underline}
.unready{color:var(--light)}
@media(max-width:700px){
 .report{grid-template-columns:1fr 1fr;gap:6px;padding:14px 2px}
 .report span{grid-row:2;grid-column:1/-1;font-size:16px}
 .report small{grid-row:1;grid-column:2}}
@media print{#overview{display:none}}`

function card(r) {
  const ticker = escape(r.symbol)
  if (!displayable(r))
    return `<div class="report unready"><b dir="ltr">${ticker}</b><span>אין דוח מאומת להצגה</span></div>`
  const count = r.evidence.length
  return `<a class="report" aria-label="${ticker}" href="#stock-${ticker}">
    <b dir="ltr">${ticker}</b><span dir="auto">${escape(r.question)}</span>
    <small><bdi>${escape(r.day)}</bdi><br>${count === 1 ? 'ראיה אחת' : count + ' ראיות'} ←</small></a>`
}

// All navigation stays within the loaded snapshot. No browser fetch or mutable state.
export function renderLab(reports = []) {
  const overview = `<div id="overview" tabindex="-1">
    <header><strong dir="ltr">TradingAgents <span class="accent">/ 02</span></strong>
      <a href="/">מעבדת שלב 1</a></header>
    <h1>מחקר מניות</h1><p>בחרו מניה כדי לקרוא את הדוח, לבדוק את המקורות ולראות אילו כלים הופעלו.</p>
    ${reports.map(card).join('') || '<aside role="status">טרם התקבלו דוחות.</aside>'}
    <footer class="info">סביבת פיתוח · הנתונים מתייחסים לתאריך המוצג בכל דוח · מחקר בלבד, ללא אישור מסחר</footer>
    </div>`
  return documentHTML(reports, overview, styles)
}
