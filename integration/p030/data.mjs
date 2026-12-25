// Research inputs only. Eligibility checks structure and finality, not provider authenticity.
import {settle} from '../../upstream/dist/engine/settlement.js'
import bank from '../p028/bank.json' with {type:'json'}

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

const blocked=reason=>({state:'blocked',reason})
// Calendar is supplied independently of both price feeds. Never realign by array index.
export function settlePrices({symbol,stock,benchmark,calendar,today,decidedAt,sessions,feeBps}) {
  if(!day(today)||typeof decidedAt!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(decidedAt)||
      !day(decidedAt.slice(0,10))||!Number.isFinite(Date.parse(decidedAt))||decidedAt.slice(0,10)>today)
    return blocked('invalid_timing')
  if(!Number.isSafeInteger(sessions)||sessions<1) return blocked('invalid_horizon')
  if(!Number.isFinite(feeBps)||feeBps<0||feeBps>=10000) return blocked('invalid_fee')
  for (const [series,ticker] of [[stock,symbol],[benchmark,'SPY']]) {
    const {eligible,reasons}=inspectPrices(series,ticker,today)
    if(!eligible) return blocked(reasons.join(','))
  }
  if(stock.basis!==benchmark.basis||stock.source!==benchmark.source) return blocked('incompatible_prices')
  const bars=series=>series.bars.map(b=>({date:b.date??b.day,final:b.final,close:b.close}))
  const a=bars(stock), b=bars(benchmark)
  if(!Array.isArray(calendar)||calendar.length!==b.length||b.some((bar,i)=>bar.date!==calendar[i]))
    return blocked('incomplete_benchmark')
  const days=new Set(calendar)
  if(a.some(bar=>!days.has(bar.date))) return blocked('unknown_session')
  const outcome=settle(decidedAt.slice(0,10),a,b,today,{sessions,decidedAt})
  if(outcome.state!=='settled') return outcome
  const fee=feeBps/10000
  const after=r=>(1+r)*(1-fee)/(1+fee)-1
  const net=after(outcome.raw),netBenchmark=after(outcome.benchmarkReturn)
  if(![net,netBenchmark,net-netBenchmark].every(Number.isFinite)) return blocked('unrepresentable_return')
  return {...outcome,symbol,source:stock.source,basis:stock.basis,feeBps,net,netBenchmark,netAlpha:net-netBenchmark}
}

// A body alone cannot attest provenance. INT-029 checks raw mapping separately.
// Do not enable the bank route on fixture data or a self-reported verification flag.
export function checkSofi(raw) {
  const reason=raw==null?'missing_capture':raw.instrument?.key!=='security:SOFI'?
    'symbol_mismatch':'unverified_provider'
  return {eligible:false,reason,requiredAccession:bank.filing.accession}
}
