// Mirrors the age windows in lib/research13/store.mjs::evidenceFor (v23.20).
// This display can warn about old data but cannot grant server eligibility.
export function freshness(asOf:unknown,now:number,source:'news'|'social'|'filings',reviewedAt?:unknown){
  const hours=source==='filings'?(reviewedAt?168:24):6
  const at=timestamp(asOf)
  if(source==="filings"&&reviewedAt&&!(timestamp(reviewedAt)<=now))return {hours,state:"unknown"} as const
  if(!Number.isFinite(at)||at>now)return {hours,state:'unknown'} as const
  return {hours,state:now-at>hours*3600000?'expired':'within'} as const
}

export function timestamp(s:unknown){
  if(typeof s!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(s))return NaN
  const day=s.slice(0,10)
  const midnight=Date.parse(day)
  return Number.isFinite(midnight)&&new Date(midnight).toISOString().startsWith(day)?Date.parse(s):NaN
}

export function channelSummary(feeds:unknown){
  if(!Array.isArray(feeds)||!feeds.length)return null
  return {ok:feeds.filter(feed=>feed?.status==='ok').length,total:feeds.length}
}

export function validCoverage(x:{checked:number,total:number,ready:{news:number,filings:number,social:number}}){
  return !!x?.ready&&Number.isInteger(x.total)&&Number.isInteger(x.checked)&&x.total>=x.checked&&x.checked>=0&&
    [x.ready.news,x.ready.filings,x.ready.social].every(n=>Number.isInteger(n)&&n>=0&&n<=x.checked)
}
