import test from 'node:test'
import assert from 'node:assert/strict'
import { validateSession, readSession } from './engine.mjs'
import { rank, select } from '../stage4a/daily.mjs'

// Fictional host records. These only exercise data handoff and verification.
function sample() {
  const bars = []
  const cursor = new Date('2023-01-02T00:00:00Z')
  while (bars.length < 300) {
    if (cursor.getUTCDay() % 6 !== 0) bars.push({
      day: cursor.toISOString().slice(0,10), open: 10, high: 11, low: 9, close: 10, volume: 100
    })
    cursor.setUTCDate(cursor.getUTCDate() + 1)
  }
  const day = bars.at(-1).day
  const rows = Array.from({length:50}, (_,i) => ({
    symbol: 'ZZ' + String.fromCharCode(65 + Math.floor(i/26), 65 + i%26),
    priceId: 'test'+i, bars, source: 'Alpaca SIP', basis: 'raw', currency: 'USD', timeframe: '1Day'
  }))
  const holdings = rows.slice(-3).map(r => r.symbol)
  const ranked = rank(rows)
  const skip = select(ranked, holdings).at(-1)
  const history = [{symbol: skip, session: bars.at(-2).day}]
  const names = select(ranked, holdings, [], new Map([[skip, history[0].session]]))
  const source = {cutoff: day+'T21:00:00Z', account: {holdings,effectiveAt: day+'T12:00:00Z'}, filings:{}}
  const reports = names.map((symbol,i) => {
    const cik = 9900000+i
    const url = 'https://www.sec.gov/Archives/edgar/data/'+cik+'/000000000000000000/test.htm'
    const fact = {cik,url,period:'2023-09-30',filed:'2023-11-10',value:12,priorYearValue:10}
    source.filings[symbol] = {fact}
    const trace = [{name:'close',reason:'latest quote'}, {name:'yoy',reason:'compare revenue'}]
    const evidence = [
      {id:'e1',day,label:'price',value:10,source:'Alpaca SIP',expression:'last(c)',unit:'USD'},
      {id:'e2',day:fact.filed,period:fact.period,label:'growth',value:20,source:url,expression:'pct_change(prior,current)',unit:'%'}
    ]
    if (i%2) {
      trace.push({name:'delegate',reason:'independent review',agent:'Reviewer',task:'review comparison'})
      evidence.push({id:'e3',day,label:'review',value:'Growth [e2]',refs:['e2'],source:'host: Reviewer'})
    }
    trace.push({name:'finish',reason:'question answered'})
    return {symbol,day,basis:'raw',mode:'host',engine:'createEngine',question:'Growth?',
      trading_approved:false,usage:{ai_credits:0,data_credits:0},limitations:['fixture only'],
      summary:'Growth [e2]',trace,evidence}
  })
  return {source,rows,reports,history}
}

test('4B selection uses earlier coverage and preserves variable specialist routing', () => {
  const x = sample()
  const model = validateSession(x)
  assert.equal(model.ranked.length,50)
  assert.deepEqual(model.selected.slice(0,2),x.source.account.holdings.slice(0,2))
  assert(!model.selected.includes(x.history[0].symbol))
  assert.deepEqual(model.reports.map(r => r.report.trace.length),[3,4,3,4,3])
})

for (const [label,change,expected] of [
  ['future portfolio',x => x.source.account.effectiveAt='2999-01-01',/as-of/],
  ['future coverage',x => x.history[0].session=x.reports[0].day,/history/],
  ['future filing',x => Object.values(x.source.filings)[0].fact.filed=x.reports[0].day,/filing cutoff/],
  ['reordered jobs',x => x.reports.reverse(),/reordered/],
  ['incomplete batch',x => x.reports.pop(),/incomplete/],
  ['SEC drift',x => x.reports[0].evidence[1].value++,/SEC evidence/],
  ['price drift',x => x.reports[0].evidence[0].value++,/price mismatch/],
  ['paid fallback',x => x.reports[0].usage.data_credits++,/cost/],
  ['execution flag',x => x.reports[0].trading_approved=true,/origin/],
  ['unexplained routing',x => x.reports[0].trace[0].reason='',/trace/],
  ['future reference',x => x.reports[1].evidence[2].refs=['e3'],/delegation/]
]) test('rejects '+label, () => {
  const x = sample()
  change(x)
  assert.throws(() => validateSession(x),expected)
})
test('reject path traversal before reading', () => assert.throws(() => readSession('.', [], '../x'), /invalid day/))
