// Long-only paper measurement. Input bars are completed sessions in chronological
// order, all using the same adjustment basis. No annualization of overlapping picks.
const positive=x=>Number.isFinite(x)&&x>0
const validDay=d=>typeof d==='string'&&/^\d{4}-\d\d-\d\d$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d
const validBar=b=>[b?.open,b?.high,b?.low,b?.close].every(positive)&&
  b.low<=Math.min(b.open,b.close)&&b.high>=Math.max(b.open,b.close)
const ny=new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',hour:'2-digit',hourCycle:'h23'})
function opening(day){
  // Resolve EDT/EST on the session itself.
  const noon=Date.parse(day)+12*3600000
  return noon+(9.5-Number(ny.format(noon)))*3600000
}
function lowerBound(rows,day){
  let lo=0,hi=rows.length
  while(lo<hi){
    const m=(lo+hi)>>>1
    if(rows[m]?.day<day)lo=m+1
    else hi=m
  }
  return lo
}
const tickers=['SPY','QQQ']
const empty=(status,reason,entryDay=null)=>({status,reason,entryDay,exitDay:null,grossPct:null,
  netPct:null,maePct:null,mfePct:null,excess:{SPY:null,QQQ:null}})
export function evaluate(bars,index,horizon,{feeBps=5,benchmarks={},completedAt}={}){
  if(!Array.isArray(bars)||!Number.isSafeInteger(index)||index<0||!validDay(bars[index]?.day)||
    !Number.isSafeInteger(horizon)||horizon<1||!Number.isFinite(feeBps)||feeBps<0||feeBps>=10000)
    return empty('invalid','input')
  let start=index+1
  if(completedAt!=null){
    const t=typeof completedAt==='string'&&/(?:Z|[+-]\d\d:\d\d)$/.test(completedAt)?Date.parse(completedAt):NaN
    if(!Number.isFinite(t))return empty('invalid','completion_time')
    while(start<bars.length&&validDay(bars[start]?.day)&&opening(bars[start]?.day)<=t)start++
  }
  const end=start+horizon-1
  let high=0,low=Infinity
  for(let i=index+1;i<=end&&i<bars.length;i++){
    const b=bars[i]
    if(!validDay(b?.day)||b.day<=bars[i-1].day)return empty('invalid','session_order')
    if(i<start)continue
    if(!validBar(b))return empty('invalid','ohlc')
    high=Math.max(high,b.high)
    low=Math.min(low,b.low)
  }
  if(end>=bars.length)return empty('pending','future_sessions',bars[start]?.day??null)
  const entryDay=bars[start].day,exitDay=bars[end].day,entryOpen=bars[start].open,exitClose=bars[end].close
  // Each side pays the same basis-point charge on its own notional.
  const fee=feeBps/10000
  const net=(open,close)=>100*(close/open*((1-fee)/(1+fee))-1)
  const netPct=net(entryOpen,exitClose)
  const excess={},benchmarkPct={}
  for(const id of tickers){
    const rows=benchmarks?.[id]
    excess[id]=benchmarkPct[id]=null
    if(!Array.isArray(rows)||!rows.length)continue
    const first=lowerBound(rows,entryDay)
    // Never treat a missing stock session as a longer holding period.
    const from=lowerBound(rows,bars[index].day)
    for(let j=from,k=index;j<rows.length&&rows[j]?.day<=exitDay;j++){
      const d=rows[j]?.day
      if(!validDay(d)||j>from&&d<=rows[j-1].day)break
      while(k<=end&&bars[k].day<d)k++
      if(k>end||bars[k].day!==d)return empty('invalid','missing_stock_session')
    }
    if(rows[first]?.day!==entryDay||rows[first+horizon-1]?.day!==exitDay||
      !positive(rows[first].open)||!positive(rows[first+horizon-1].close))continue
    let aligned=true
    for(let i=0;i<horizon;i++)if(rows[first+i]?.day!==bars[start+i].day)aligned=false
    if(!aligned)continue
    benchmarkPct[id]=net(rows[first].open,rows[first+horizon-1].close)
    excess[id]=netPct-benchmarkPct[id]
  }
  return {status:'ok',entryDay,entryOpen,exitDay,exitClose,feeBps,grossPct:100*(exitClose/entryOpen-1),
    netPct,maePct:100*(low/entryOpen-1),mfePct:100*(high/entryOpen-1),benchmarkPct,excess}
}
const avg=a=>a.length?a.reduce((x,y)=>x+y,0)/a.length:null
export function summarize(outcomes){
  const ok=outcomes.filter(x=>x?.status==='ok'&&Number.isFinite(x.netPct))
  const values=ok.map(x=>x.netPct).sort((a,b)=>a-b)
  const count=values.length,mid=Math.floor(count/2)
  const excess=id=>ok.map(x=>x.excess?.[id]).filter(Number.isFinite)
  const spy=excess('SPY'),qqq=excess('QQQ')
  return {count,pending:outcomes.filter(x=>x?.status==='pending').length,meanPct:avg(values),
    medianPct:count?(values[mid]+values[(count-1)>>1])/2:null,
    winPct:count?100*values.filter(x=>x>0).length/count:null,
    maePct:avg(ok.map(x=>x.maePct).filter(Number.isFinite)),mfePct:avg(ok.map(x=>x.mfePct).filter(Number.isFinite)),
    spyPct:avg(spy),qqqPct:avg(qqq),spyCount:spy.length,qqqCount:qqq.length}
}
// Decimal daily portfolio returns, zero risk-free rate, sample standard deviation.
// Drawdown is signed and includes the initial equity level.
export function risk(dailyReturnsDecimal){
  const a=dailyReturnsDecimal
  if(!Array.isArray(a)||!a.length||a.some(x=>!Number.isFinite(x)||x< -1))return {maxDrawdownPct:null,sharpe:null}
  let equity=1,peak=1,drawdown=0,ss=0
  const mean=avg(a)
  for(const x of a){
    equity*=1+x
    peak=Math.max(peak,equity)
    drawdown=Math.min(drawdown,equity/peak-1)
    ss+=(x-mean)**2
  }
  return {maxDrawdownPct:drawdown*100,sharpe:a.length>1&&ss>0&&a.some(x=>x!==a[0])?mean*Math.sqrt(252*(a.length-1)/ss):null}
}
