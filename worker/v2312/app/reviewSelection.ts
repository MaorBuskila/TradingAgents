type Report={id:string,label:string,body:string}
export type Review={
  symbol:string,day:string,gate:'Wait',trading_approved:false,
  analysis:{rating?:string,symbol:string,observedAt:string,supported:number,summary:string,counter:string,trigger:string,note:string,
    links:{label:string,url:string}[],reports:Report[]}
}
export const groups=[
  {label:'מחקר',ids:['market','social','news','fundamentals']},
  {label:'דיון והמלצה',ids:['bull','bear','research_manager','trader']},
  {label:'הערכת סיכון והכרעה',ids:['aggressive','conservative','neutral','portfolio_manager']}
]
function checked(value:unknown,s:string):value is Review {
  const r=value as Review|null
  const a=r?.analysis
  return !!r&&r.symbol===s&&r.gate==='Wait'&&r.trading_approved===false&&/^\d{4}-\d\d-\d\d$/.test(r.day)&&
    !!a&&a.symbol===s&&Date.parse(a.observedAt)<=Date.now()&&Array.isArray(a.reports)&&a.reports.length===12&&
    groups.flatMap(g=>g.ids).every((id,i)=>a.reports[i]?.id===id&&typeof a.reports[i].body==='string')&&Array.isArray(a.links)
}

export function reviewUrl(symbol:string,day:string|null){
  if(day!==null&&!/^\d{4}-\d{2}-\d{2}$/.test(day))throw Error('invalid_day')
  return '/api/morning14?'+(day===null?'symbol='+encodeURIComponent(symbol):'day='+day)
}

export function latestUrl(symbol:string){
  return '/?symbol='+encodeURIComponent(symbol)+'#ta-chart'
}

// A day returns a brief, a symbol returns a review. Never fall back across days.
export function resolveReview(value:unknown,symbol:string,day:string|null):Review|null {
  const data=value as Partial<Review>&{review?:unknown,archived?:boolean,selected?:string|null}
  if(day===null){
    if(data?.symbol!==symbol)throw Error('wrong_symbol')
    if(data.review===null)return null
    if(!checked(data.review,symbol))throw Error('invalid_review')
    return data.review
  }
  if(!data?.archived||data.day!==day||data.gate!=='Wait'||data.trading_approved!==false)
    throw Error('invalid_archive')
  if(data.selected!==symbol||!data.analysis)return null
  const review={symbol,day,gate:data.gate,trading_approved:data.trading_approved,analysis:data.analysis}
  if(!checked(review,symbol))throw Error('invalid_archived_review')
  return review
}
