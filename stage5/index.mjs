// Run against a private, immutable copy of completed continuity sessions.
import assert from 'node:assert/strict'
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {readSession} from './engine.mjs'
import {loadPanel, smartMoney} from './data.mjs'
import {inspectPrices} from './prices.mjs'
import {renderBrief} from './ui.mjs'
import {timestamp} from './ui/researchFreshness.ts'
import {benchmarkCoverage} from './ui/benchmarkCoverage.ts'

export function review(prices, ledger, date, tsv) {
  const rows = loadPanel(prices, date)
  const session = readSession(ledger, rows, date)
  const held = new Set(session.holdings)
  const sm = smartMoney(tsv, date)
  const gates = rows.map(r => inspectPrices(r, r.symbol, date))
  assert(gates.every(g=>!g.eligible && g.reasons.includes('unverified_basis') &&
    g.reasons.every(k=>['unverified_basis','unconfirmed_close'].includes(k))), 'unexpected price basis')
  const coverage = benchmarkCoverage(session.reports.length, 0, null)
  const reports = session.reports.map(({symbol,report}, i) => {
    const record = sm.bySymbol[symbol]
    const role = (i===4?'סבב כיסוי · ':'') + (held.has(symbol)?'בתיק השמור':'מחוץ לתיק')
    const closes = rows.find(r=>r.symbol===symbol).bars.map(b=>b.close)
    const smart = record
      ? record.voters+' מנהלים הגדילו החזקה, מתוכם '+record.newPositions+' פתחו החזקה חדשה.'
      : 'אין נתון למניה במדגם המצומצם.'
    return {...report, role, closes, smartMoney:sm.status==='available' ? smart : undefined}
  })
  assert(timestamp(session.effectiveAt) <= timestamp(session.cutoff), 'unknown portfolio timestamp')
  const warnings = [
    'שחזור היסטורי לפי תיק שמור מ־'+session.effectiveAt.slice(0,10)+'. אין סנכרון עם הברוקר.',
    'השוואה למדד אינה זמינה. כיסוי תוצאות מאומתות '+coverage.ratio+'. המחירים אינם מתואמים.',
    sm.status==='available' ? 'Smart Money · מדגם חלקי לרבעון 3 של 2026. אינו משפיע על הדירוג.' : 'נתוני Smart Money אינם זמינים למועד הזה.'
  ]
  return {date, scanned:rows.length, warnings, reports}
}

if (import.meta.main) {
  const [prices,ledger,out,...dates] = process.argv.slice(2)
  assert(dates.length && new Set(dates).size===dates.length, 'supply distinct market dates')
  const tsv = readFileSync(new URL('./sm063-latest.tsv',import.meta.url),'utf8')
  const pages = dates.map(day=>{
    const view = review(prices,ledger,day,tsv)
    const html = renderBrief(view)
    assert.equal(html, renderBrief(review(prices,ledger,day,tsv)), 'unstable replay')
    return {day,html}
  })
  mkdirSync(out,{mode:0o700})
  for(const {day,html} of pages)writeFileSync(join(out,day+'.html'), html,{flag:'wx',mode:0o600})
  console.log('Verified daily pages:', pages.length)
}
