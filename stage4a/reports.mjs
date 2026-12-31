// Import the existing LAB-245 Stage 3 contract. Never infer an SEC issuer
// from a user-controlled URL. A new lab cohort requires a trusted CIK map.
export const labIssuers = Object.freeze( { MA:1141391, CSCO:858877, CRM:1108524, V:1403161, NFLX:1065280 })
const metrics = {
  close:['last(c)','USD'], ma20:['mean(c)','USD'],
  return:['pct_change(first(c),last(c))','%'], risk:['stdev(changes)','%'],
  filing:['current','USD millions'], yoy:['pct_change(prior,current)','%']
}
const check = (ok,label) => { if (!ok) throw new Error('Invalid lab report: '+label) }
const text = s => typeof s==='string' && !!s.trim()
const date = s => text(s) && /^\d{4}-\d\d-\d\d$/.test(s) &&
  Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0,10)===s

function cited(s, ids) {
  check(text(s),'missing text')
  const refs = [...s.matchAll(/\[(e[^\]]*)\]/g)].map(m=>m[1])
  check(refs.length && refs.every(id=>ids.has(id)),'citations')
}

function recalculate(bars, symbol, day) {
  check(Array.isArray(bars) && bars.length>=50,'history')
  const rows = bars.slice(-50)
  check(rows.at(-1).day===day && rows.every((b,i)=>date(b.day) &&
    (!i || rows[i-1].day<b.day) && (b.symbol===undefined || b.symbol===symbol) &&
    Number.isFinite(b.close) && b.close>0),'price window')
  const c = rows.map(b=>b.close)
  const mean = xs => xs.reduce((a,b)=>a+b,0)/xs.length
  const changes = c.slice(1).map((v,i)=>100*(v/c[i]-1))
  const avg = mean(changes)
  return { close:c.at(-1), ma20:mean(c.slice(-20)), return:100*(c.at(-1)/c[0]-1),
    risk:Math.sqrt(changes.reduce((sum,v)=>sum+(v-avg)**2,0)/(changes.length-1)) }
}

// The optional Dev window verifies price arithmetic. SEC values and the
// specialist's interpretation are attributed to the lab, not independently fetched.
export function validate(payload, expectedSymbol, day, bars, issuers=labIssuers) {
  const report = structuredClone(payload)
  check(report && report.symbol===expectedSymbol && Object.hasOwn(issuers,expectedSymbol) && Number.isSafeInteger(issuers[expectedSymbol]) && issuers[expectedSymbol]>0,'symbol')
  check(date(day) && report.day===day && report.basis==='raw','session')
  check(report.engine==='createEngine' && report.mode==='host' &&
    report.trading_approved===false && text(report.question),'origin')
  check(report.usage?.ai_credits===0 && report.usage.data_credits===0,'cost')
  const {symbol,summary,evidence,trace,limitations} = report
  check(Array.isArray(limitations) && limitations.length && limitations.every(text),'limitations')
  check(Array.isArray(evidence) && Array.isArray(trace) && trace.length===evidence.length+1 &&
    trace.at(-1).name==='finish' && trace.every(t=>text(t.reason)),'trace')
  const prices = bars===undefined ? null : recalculate(bars,symbol,day)
  const ids = new Set(), urls = new Set(), names = new Set()
  let period
  for (const [i,e] of evidence.entries()) {
    const {name,agent,task} = trace[i]
    check(e.id==='e'+(i+1) && text(e.label),'evidence')
    if (name==='delegate') {
      check(text(agent) && text(task) && e.source==='host: '+agent && e.day===day,'specialist')
      check(Array.isArray(e.refs) && e.refs.length && e.refs.every(id=>ids.has(id)),'delegation')
      cited(e.value,new Set(e.refs))
    } else {
      check(Object.hasOwn(metrics,name) && Number.isFinite(e.value) &&
        e.expression===metrics[name][0] && e.unit===metrics[name][1],'calculation')
      if (name==='filing' || name==='yoy') {
        const prefix = 'https://www.sec.gov/Archives/edgar/data/'+issuers[symbol]+'/'
        check(text(e.source) && e.source.startsWith(prefix) &&
          /^\d{18}\/[\w.-]+\.html?$/.test(e.source.slice(prefix.length)),'SEC issuer')
        check(date(e.period) && e.period<day && (!period || e.period===period),'period')
        period=e.period
        urls.add(e.source)
      } else {
        check(e.source==='Alpaca SIP' && e.day===day,'price source')
        if (prices) check(Math.abs(prices[name]-e.value)<1e-7,'price mismatch')
      }
    }
    ids.add(e.id)
    names.add(name)
  }
  check(names.has('close') && urls.size===1,'incomplete research')
  cited(summary,ids)
  return {symbol,day,summary,sources:[...urls],report}
}
