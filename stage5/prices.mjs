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
