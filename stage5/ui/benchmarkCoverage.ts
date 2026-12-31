function isCount(value:unknown):value is number {
  return typeof value==='number' && Number.isSafeInteger(value) && value>=0
}

// Never extrapolate to observations lacking matching benchmark dates.
export function benchmarkCoverage(total:unknown,matched:unknown,spread:unknown) {
  if(!isCount(total)||!isCount(matched)||matched>total)
    return {state:'invalid',ratio:'—',value:null}
  const ratio=matched+'/'+total
  if(!matched||typeof spread!=='number'||!Number.isFinite(spread))
    return {state:'missing',ratio,value:null}
  return {state:matched===total?'full':'partial',ratio,value:spread}
}

export function sampleSummary(count:unknown,pending:unknown) {
  if(!isCount(count))return 'מספר התצפיות שהושלמו חסר.'
  const completed=count?'תצפיות שהושלמו · '+count:'טרם הושלמו תצפיות בטווח הזה'
  return completed+(isCount(pending)?' · בהמתנה '+pending:' · מספר התצפיות בהמתנה חסר')
}
