// Node 24 --experimental-transform-types, with the pinned upstream submodule.
// Direct mode executes the original calc evaluator. The optional full-engine
// mode also passes every step through the existing LAB-245 transport.
import { evaluate } from '../upstream/src/compute/expression.ts'
import { inspectPrices } from '../stage1/integration/gate.mjs'
import { ciks } from './data.mjs'

const check = (ok, message) => { if (!ok) throw Error(message) }
const validDay = d => typeof d === 'string' && /^\d{4}-\d\d-\d\d$/.test(d) &&
  Number.isFinite(Date.parse(d)) && new Date(d).toISOString().slice(0,10) === d
const text = (s, max = 800) => typeof s === 'string' && s.trim() && s.length <= max

export function validateResearchInput(input, expectedSymbol = input.symbol) {
  const {symbol,day,bars,source,basis,filing:f} = input
  check(Object.hasOwn(ciks,symbol) && symbol === expectedSymbol, 'unregistered or mismatched issuer')
  check(validDay(day) && day <= new Date().toISOString().slice(0,10), 'invalid as-of date')
  const {reasons} = inspectPrices(input,expectedSymbol,day)
  check(reasons.every(r=>['unverified_basis','unconfirmed_close'].includes(r)), 'invalid prices: '+reasons)
  check(basis === 'unadjusted-close' && bars.length >= 2 && bars.at(-1).day === day,
    'unexpected basis, incomplete or stale prices')
  check(source === 'https://stockanalysis.com/stocks/'+symbol.toLowerCase()+'/history/', 'wrong price source')
  for (const b of bars) {
    check(validDay(b.day) && ![0,6].includes(new Date(b.day).getUTCDay()), 'invalid bar day')
    check([b.open,b.high,b.low,b.close].every(n=>Number.isFinite(n) && n>0 && n>=b.low && n<=b.high)
      && Number.isSafeInteger(b.volume) && b.volume>0, 'invalid OHLCV')
  }
  const url = new URL(f.url)
  check(url.origin==='https://www.sec.gov' && !url.username && !url.password &&
    url.pathname.startsWith('/Archives/edgar/data/'+Number(ciks[symbol])+'/'), 'wrong SEC issuer')
  check(validDay(f.period) && validDay(f.filed) && f.period <= f.filed && f.filed <= day,
    'future or invalid filing')
  check(['10-Q','10-K'].includes(f.form) && f.unit === 'USD' && text(f.metric) &&
    Number.isFinite(f.value) && (f.priorYearValue == null || Number.isFinite(f.priorYearValue)), 'invalid SEC fact')
  check(Array.isArray(input.limitations) && input.limitations.every(s=>text(s)), 'missing limitations')
  return reasons
}

function catalog({bars,filing:f,source,day}) {
  const c = bars.map(b=>b.close)
  const price = {source,day,unit:'USD'}
  const sec = {source:f.url,day:f.filed,period:f.period,unit:f.unit}
  const fact = f.metric+' ('+f.period+')'
  const tools = {
    close: {...price,label:'Close',expression:'last(c)',values:{c}},
    return: {...price,label:'Price change since '+bars[0].day,unit:'%',
      expression:'pct_change(first(c),last(c))',values:{c}},
    filing: {...sec,label:fact,expression:'current',values:{current:f.value}}
  }
  if (c.length>=3) tools.risk = {...price,label:'Sample volatility of '+(c.length-1)+' daily price changes',
    unit:'%',expression:'stdev(changes)',values:{changes:c.slice(1).map((n,i)=>(n/c[i]-1)*100)}}
  if (c.length>=20) tools.ma20 = {...price,label:'20-session SMA',expression:'mean(c)',values:{c:c.slice(-20)}}
  if (f.priorYearValue>0) tools.yoy = {...sec,label:fact+' YoY',unit:'%',expression:'pct_change(prior,current)',
    values:{prior:f.priorYearValue,current:f.value}}
  return tools
}

function cited(summary,evidence) {
  check(text(summary,4000), 'empty summary')
  const citations = [...summary.matchAll(/\[([^\]]+)\]/g)].map(m=>m[1])
  check(citations.every(id=>evidence.some(e=>e.id===id)) && evidence.every(e=>citations.includes(e.id)),
    'missing or unknown citations')
  return summary
}

// Optional choose(context) returns {name,reason} and may attach summary on
// finish. No provider key, model endpoint, or hard-coded ticker strategy.
export async function research(snapshot,question,{choose,upstream=false}={}) {
  const input = structuredClone(snapshot)
  const {symbol,day,basis} = input
  const flags = validateResearchInput(input)
  check(text(question),'research question required')
  check(!choose || typeof choose==='function','invalid host')
  const bridge = upstream ? await import('../cloud245/engine/advance.mjs') : null
  const specialists = bridge?.specialists ?? []
  const tools = catalog(input)
  const trace = [], evidence = [], delegated = new Set()
  let state = null
  const advance = async action => {
    if (!bridge) return
    state = await bridge.advance(state,state?'Continue from evidence.':symbol+' '+question,action)
  }
  for (;;) {
    const available = Object.keys(tools)
    const remaining = specialists.filter(a=>!delegated.has(a))
    if (evidence.length) {
      available.push('finish')
      if (remaining.length) available.push('delegate')
    }
    const decision = choose ? await choose(structuredClone({
      symbol,question,input,available,evidence,specialists:remaining
    })) : {name:available[0],reason:'Deterministic metrics replay'}
    const {name,reason} = decision
    check(available.includes(name) && text(reason), 'unsupported, repeated or unexplained choice')
    trace.push({name,reason})
    if (name==='finish') {
      const summary = cited(decision.summary ?? evidence.map(e=>
        e.label+' '+(typeof e.value==='number'?Number(e.value.toFixed(4))+' '+e.unit:e.value)+' ['+e.id+']'
      ).join(' · '),evidence)
      await advance({text:summary})
      if (bridge) check(state.answer===summary, 'terminal answer mismatch')
      const limitations = [...input.limitations,
        'Historical closes as published, adjusted for splits but excluding dividends.',
        'Source dates and citations checked. Narrative meaning is not verified automatically.']
      return {symbol,question,day,basis,summary,evidence,trace,limitations,flags,
        mode:choose?'host':'metrics',engine:bridge?'createEngine':'upstream-evaluate',
        usage:{ai_credits:0,data_credits:0},trading_approved:false}
    }
    const id = 'e'+(evidence.length+1)
    if (name==='delegate') {
      const {agent,task,report} = decision
      check(remaining.includes(agent) && text(task) && task.trim().length>=10, 'invalid delegation')
      cited(report,evidence)
      const refs = evidence.map(e=>e.id)
      await advance({name,args:{agent,task,evidence:refs},report})
      check(state.rows.at(-1).id===id && state.delegation?.agent===agent, 'delegation mismatch')
      delegated.add(agent)
      Object.assign(trace.at(-1),{agent,task})
      evidence.push({id,source:'host: '+agent,refs,day,label:agent,unit:'',value:report})
      continue
    }
    const {expression,values,...metadata} = tools[name]
    const {value,error} = evaluate(expression,values)
    check(Number.isFinite(value),error || 'invalid calculation')
    await advance({name:'calc',args:{expression,values}})
    if (bridge) {
      const row = state.rows.at(-1)
      check(row.id===id && row.tool==='calc' && row.payload.value===value,'calc evidence mismatch')
    }
    evidence.push({id,...metadata,value,expression})
    delete tools[name]
  }
}
