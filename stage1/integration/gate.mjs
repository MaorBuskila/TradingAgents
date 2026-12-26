// inspectPrices and its helpers from INT-030, blob 511dd72746a145d3a9c89bd6530f18e5c9c9c529.
const day = x => typeof x==='string' && /^\d{4}-\d\d-\d\d$/.test(x) &&
  Number.isFinite(Date.parse(x)) && new Date(x).toISOString().slice(0,10)===x
const adjusted = new Set(['split','dividendsAndSplits'])

export function inspectPrices(series,expectedSymbol,today=new Date().toISOString().slice(0,10)) {
  const errors=new Set()
  if(typeof expectedSymbol!=='string'||!expectedSymbol.trim()||series?.symbol!==expectedSymbol)
    errors.add('symbol_mismatch')
  if(!day(today)) errors.add('invalid_as_of')
  if(typeof series?.source!=='string'||!series.source.trim()) errors.add('missing_source')
  if(!adjusted.has(series?.basis)) errors.add('unverified_basis')
  if(series?.currency!=='USD') errors.add('unexpected_currency')
  if(series?.timeframe!==undefined&&series.timeframe!=='1Day') errors.add('unexpected_timeframe')
  if(!Array.isArray(series?.bars)||!series.bars.length) errors.add('missing_bars')
  else {
    let previous=''
    for(const bar of series.bars) {
      const date=bar?.date??bar?.day
      if(!day(date)||date<=previous||date>today||
         (bar?.date!==undefined&&bar?.day!==undefined&&bar.date!==bar.day)) errors.add('invalid_session')
      else previous=date
      if(bar?.symbol!==undefined&&bar.symbol!==expectedSymbol) errors.add('symbol_mismatch')
      if(bar?.final!==true) errors.add('unconfirmed_close')
      if(!Number.isFinite(bar?.close)||bar.close<=0) errors.add('invalid_close')
    }
  }
  return {eligible:!errors.size,reasons:[...errors]}
}


const check=(ok,why)=>{if(!ok)throw Error('INT-030: '+why)}
const count=n=>Number.isSafeInteger(n)&&n>=0
function meter(m){
  const data=m?.data_credits??m?.provider_credits
  check(data===0&&m.ai_credits===0,'provider spend')
  for(const k of ['data_credits','provider_credits'])if(k in m)check(m[k]===0,'credit conflict')
}
function checkBars(input,bars,today){
  const result=inspectPrices({...input,bars},'NVDA',today)
  // Unadjusted or indicative closes can inform research, never settlement.
  check(result.reasons.every(x=>x==='unverified_basis'||x==='unconfirmed_close'),'invalid series')
  for(const b of bars){
    check(![0,6].includes(new Date(b.day).getUTCDay()),'invalid weekday')
    if(['open','low','high'].some(k=>k in b)){
      check([b.open,b.low,b.high,b.close].every(x=>Number.isFinite(x)&&x>0&&x>=b.low&&x<=b.high),'invalid OHLC')
    }
    if('volume' in b)check(count(b.volume)&&b.volume>0,'invalid volume')
  }
}
export function validateInput(input){
  const q=input?.dataQuality
  check(input?.symbol==='NVDA'&&input.basis==='raw'&&input.currency==='USD','NVDA USD raw only')
  check(typeof q?.asOf==='string'&&Number.isFinite(Date.parse(q.asOf))&&q.asOf.endsWith('Z'),'missing cutoff')
  const today=q.asOf.slice(0,10)
  check(count(q.requests)&&q.requests<=9,'request cap')
  for(const record of [input,input.dataQuality]){
    for(const k of ['meter','usage','budget'])if(k in record)meter(record[k])
    if(['data_credits','provider_credits','ai_credits'].some(k=>k in record))meter(record)
  }
  check(['verified','historical','unconfirmed'].includes(q.mode)&&q.priceFinal===(q.mode==='verified'),'inconsistent finality')
  checkBars(input,input.bars,today)
  checkBars(input,input.history50,today)
  const b=input.bars,h=input.history50,end=b.at(-1).day
  check(b.length>=2&&h.length>=b.length&&b.every((x,i)=>x.day===h[h.length-b.length+i].day&&x.close===h[h.length-b.length+i].close),'series disagreement')
  check(input.sources?.prices?.date===end,'price source date')
  if(q.mode!=='historical')check(day(q.expectedDay)&&end===q.expectedDay&&input.sources.prices.origin!=='archive','stale price')
  if(q.priceFinal)check(input.quality?.independentConfirmation===true,'confirmation missing')
  for(const s of Object.values(input.sources)){
    if('symbol' in s)check(s.symbol==='NVDA','source symbol')
    if('instrumentKey' in s)check(s.instrumentKey==='security:NVDA','source identity')
    if('date' in s)check(day(s.date)&&s.date<=today,'source date')
  }
  const sec=input.sources.sec
  if(sec){
    check(day(sec.period)&&sec.period<=sec.date,'filing dates')
    if('accession' in sec)check(/^0001045810-\d{2}-\d{6}$/.test(sec.accession),'issuer accession')
    if('cik' in sec)check(Number(sec.cik)===1045810,'issuer cik')
    const facts=sec.usd_millions
    check(Number.isFinite(facts?.revenue)&&facts.revenue>0&&Number.isFinite(facts.net_income),'invalid filing amounts')
  }
  return {eligible:false,trading_approved:false,mode:q.mode}
}

// INT-031 immutable run and terminal envelope checks, specialized for stage1.
export function validateTransition(s,next){
  validateInput(next.input)
  meter(s.budget)
  meter(next.budget)
  check(s.status==='open'&&['open','completed'].includes(next.status),'invalid transition')
  check(s.symbol==='NVDA'&&next.symbol===s.symbol&&s.run===next.run&&s.question===next.question&&
    s.input_id===next.input_id&&JSON.stringify(s.input)===JSON.stringify(next.input),'changed research input')
  check(count(s.revision)&&next.revision===s.revision+1&&count(s.attempts)&&
    next.attempts===s.attempts+1&&next.attempts<=s.budget.max_attempts&&
    next.budget.max_attempts===s.budget.max_attempts&&count(next.elapsed_ms)&&next.elapsed_ms>=s.elapsed_ms,'invalid counters')
  const x=next.envelope
  if(next.status==='completed'){
    check(x?.run_id===next.run&&x.decision_id===next.run+'.decision'&&x.symbol===next.symbol&&
      x.input_id===next.input_id&&x.trading_approved===false&&x.price?.final===false&&
      x.resume?.revision===next.revision&&x.usage?.requests===next.input.dataQuality.requests,'unsafe projection')
    meter(x.usage)
  }else check(!x,'premature decision')
}
