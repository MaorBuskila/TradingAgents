// Worker-safe. The caller supplies a trusted LAB-245 bridge and an authenticated
// store. Persist state server-side only. A digest detects corruption, not forgery.
import {catalog,cited,check,text,validDay} from './tools.mjs'

const ciks = {NVDA:1045810,MSFT:789019,SOFI:1818874,TSLA:1318605,XOM:2115436}
const clone = x => JSON.parse(JSON.stringify(x))
async function digest(x) {
  const bytes = new TextEncoder().encode(JSON.stringify(x,(_,v)=>
    v && typeof v==='object' && !Array.isArray(v)
      ? Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])) : v))
  const hash = await crypto.subtle.digest('SHA-256',bytes)
  return Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('')
}

function validate({symbol,day,bars,basis,source,currency,filing:f,limitations}) {
  check(Object.hasOwn(ciks,symbol) && currency==='USD' && basis==='unadjusted-close' &&
    source==='https://stockanalysis.com/stocks/'+symbol.toLowerCase()+'/history/', 'price source')
  check(validDay(day) && day<=new Date().toISOString().slice(0,10) && bars.length===50 &&
    bars.at(-1).day===day, 'invalid snapshot day or history')
  bars.forEach((b,i)=>{
    check(validDay(b.day) && ![0,6].includes(new Date(b.day).getUTCDay()) &&
      (!i || bars[i-1].day<b.day) && (b.symbol===undefined || b.symbol===symbol) &&
      [b.open,b.high,b.low,b.close].every(x=>Number.isFinite(x) && x>0 && x>=b.low && x<=b.high) &&
      Number.isSafeInteger(b.volume) && b.volume>0,'invalid OHLCV')
  })
  const prefix = 'https://www.sec.gov/Archives/edgar/data/'+ciks[symbol]+'/'
  check(validDay(f.period) && validDay(f.filed) && f.period<f.filed && f.filed<day &&
    f.form==='10-Q' && f.unit==='USD' && text(f.metric) &&
    f.url.startsWith(prefix) && /^\d{18}\/[a-z]+-\d{8}\.htm$/.test(f.url.slice(prefix.length)) &&
    f.url.endsWith('/'+symbol.toLowerCase()+'-'+f.period.replaceAll('-','')+'.htm') &&
    [f.value,f.priorYearValue].every(n=>Number.isSafeInteger(n)&&n>0), 'invalid filing')
  check(Array.isArray(limitations) && limitations.every(t=>text(t)), 'limitations')
}

// choose may provide as many actions as needed or return null to release the
// Worker. save(next, expectedRevision) must reject a stale write. With no save,
// atomically commit returned state against the starting revision before use.
export async function runHost(snapshot,question,{bridge,choose,state,save}={}) {
  const input = clone(snapshot)
  validate(input)
  const {symbol,day,basis,filing} = input
  check(text(question) && typeof bridge?.advance==='function' && Array.isArray(bridge.specialists),'invalid host')
  const identity = await digest([question,input])
  let s = {identity,revision:0,evidence:[],trace:[],engine:null}
  if (state) {
    const {checksum,...body} = clone(state)
    check(body.identity===identity && checksum===await digest(body), 'state mismatch')
    s = body
  }
  const sealed = async()=>({...clone(s),checksum:await digest(s)})
  const tools = catalog(input)
  while (!s.report) {
    const available = Object.keys(tools).filter(name=>!s.trace.some(t=>t.name===name))
    const specialists = bridge.specialists.filter(agent=>!s.trace.some(t=>t.agent===agent))
    const {revision,evidence} = s
    if (evidence.length) {
      available.push('finish')
      if (specialists.length) available.push('delegate')
    }
    const context = {symbol,question,revision,available,specialists,evidence,day,
      metric:filing.metric,period:filing.period,window:input.bars.length}
    const decision = choose ? await choose(clone(context)) : null
    if (decision==null) return {status:'pending',state:await sealed(),context:clone(context)}
    const {name,reason,agent,task,report,summary} = decision
    check(decision.revision===revision && available.includes(name) && text(reason),'stale or invalid choice')
    const trace = {name,reason}
    let action,metadata
    if (name==='finish') {
      action = {text:cited(summary,evidence)}
    } else if (name==='delegate') {
      check(specialists.includes(agent) && text(task) && task.trim().length>=10 && text(report,3000),'invalid delegation')
      const refs = evidence.map(e=>e.id)
      action = {name,args:{agent,task,evidence:refs},report:cited(report,evidence)}
      Object.assign(trace,{agent,task})
      metadata = {source:'host: '+agent,refs,day,label:agent,unit:'',value:report}
    } else {
      const {expression,values,...fields} = tools[name]
      action = {name:'calc',args:{expression,values}}
      metadata = {...fields,expression}
    }
    const result = await bridge.advance(s.engine,s.engine?'Continue from evidence.':symbol+' '+question,action)
    const {checkpoint,rows} = result
    check(checkpoint.restore.turns===revision+1 && rows.length===evidence.length+(metadata?1:0),'engine revision')
    s.engine = clone({checkpoint,rows})
    s.revision++
    s.trace.push(trace)
    if (metadata) {
      const row = rows.at(-1)
      const id = 'e'+(evidence.length+1)
      check(row.id===id,'unexpected evidence ID')
      if (name==='delegate') {
        check(row.tool==='run_agent' && result.delegation?.agent===agent &&
          row.payload?.report===report && row.payload.status==='completed','delegation mismatch')
      } else {
        check(row.tool==='calc' && row.payload?.expression===metadata.expression &&
          Number.isFinite(row.payload.value),'calculation failed')
        metadata.value = row.payload.value
      }
      evidence.push({id,...metadata})
    } else {
      check(result.answer===summary,'terminal answer mismatch')
      s.report = {symbol,question,day,basis,summary,evidence,trace:s.trace,
        limitations:[...input.limitations,'Host-supplied interpretation. Citations checked for existence only.'],
        flags:['unverified_basis','unconfirmed_close'],mode:'host',engine:'createEngine',
        usage:{ai_credits:0,data_credits:0},trading_approved:false}
    }
    if (save) check(await save(await sealed(),revision)!==false,'save conflict')
  }
  return {status:'done',state:await sealed(),report:clone(s.report)}
}
