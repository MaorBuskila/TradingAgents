import {evaluate,summarize,risk} from './metrics.mjs'

const periods=[5,20,60]
const eachPeriod=fn=>Object.fromEntries(periods.map(h=>[h,fn(h)]))
const triggers=['move','cross','volume','both']
const validBar=b=>b&&[b.open,b.close,b.high,b.low,b.volume].every(x=>Number.isFinite(x)&&x>0)&&
  b.low<=Math.min(b.open,b.close)&&b.high>=Math.max(b.open,b.close)
const jump=(a,b)=>Math.abs(b.close-a.close)>=a.close*.4

// morning14/scan eligibility and order with no holdings or thesis overrides.
// Only SMA50, yesterday's SMA50 and the prior 20 volumes are needed here.
// Match summation order to avoid crossing artifacts on a flat series.
function signal(symbol,bars,i){
  const {day,close,volume}=bars[i],prev=bars[i-1].close
  const pct=(close-prev)*100/prev,magnitude=Math.abs(pct)+1e-12
  if(magnitude<1.5)return null
  let ma=0,prior=0,vol=0
  for(let j=i-49;j<=i;j++){
    ma+=bars[j].close
    prior+=bars[j-1].close
    if(j>i-20)vol+=bars[j-1].volume
  }
  const cross=prev<=prior/50&&close>ma/50?'up':prev>=prior/50&&close<ma/50?'down':null
  const volRatio=volume/(vol/20),spike=volRatio>=1.5
  if(magnitude<3&&!cross&&!spike)return null
  // Mutually exclusive. Cross and volume take precedence over a large move.
  const trigger=cross?(spike?'both':'cross'):(spike?'volume':'move')
  return {day,symbol,close,pct,volRatio,cross,trigger}
}

function align(bySymbol){
  const symbols=Object.keys(bySymbol).filter(s=>s!=='SPY'&&s!=='QQQ').sort()
  if(!symbols.length)throw new TypeError('empty_universe')
  const days=new Set()
  for(const s of symbols){
    let prev=''
    for(const {day,symbol} of bySymbol[s]){
      if((symbol!==undefined&&symbol!==s)||typeof day!=='string'||prev>=day)throw new TypeError('invalid_series')
      if(!days.has(day)){
        const date=new Date(day)
        if(!Number.isFinite(+date)||date.toISOString().slice(0,10)!==day||[0,6].includes(date.getUTCDay()))
          throw new TypeError('invalid_session')
      }
      days.add(day)
      prev=day
    }
  }
  const calendar=Array.from(days).sort()
  const series=symbols.map(symbol=>{
    const index=new Map(bySymbol[symbol].map(b=>[b.day,b]))
    return {symbol,bars:calendar.map(day=>index.get(day)),since:0}
  })
  return {calendar,series}
}

// A signal at the exit close may initiate the next position at tomorrow's
// open. Idle sessions earn zero. Never discard an invalid trade and resume
// with hindsight. In that case the entire portfolio estimate is unavailable.
function simulate(events,length,h,fee){
  const daily=Array(Math.max(0,length-51)).fill(0)
  const positions=[]
  let free=50,trades=0,open=false
  for(const {i,bars,pick} of events){
    if(i<free||i===length-1)continue
    const result=pick.outcomes[h]
    if(result.status==='invalid')return {trades,totalPct:null,maxDrawdownPct:null,sharpe:null,status:'invalid'}
    const entry=bars[i+1].open
    let prior=1
    free=i+h
    for(let j=i+1;j<=Math.min(free,length-1);j++){
      const value=j===free?1+result.netPct/100:bars[j].close/entry/(1+fee)
      daily[j-51]=value/prior-1
      prior=value
    }
    const last=bars[Math.min(free,length-1)]
    positions.push({symbol:pick.symbol,entryDay:bars[i+1].day,entry,through:last.day,
      close:last.close,closed:free<length,netPct:(prior-1)*100})
    if(free<length)trades++
    else open=true
  }
  return {trades,open,positions,status:'ok',totalPct:100*(daily.reduce((v,x)=>v*(1+x),1)-1),...risk(daily)}
}

export function backtest(bySymbol,options={}){
  const {calendar,series}=align(bySymbol)
  const feeBps=options.feeBps??5
  if(!Number.isFinite(feeBps)||feeBps<0||feeBps>=10000)throw new TypeError('invalid_fee')
  const events=[]
  let quiet=0,skipped=0
  for(let i=0;i<calendar.length;i++){
    let lead=null,complete=true
    for(const row of series){
      const {bars,symbol}=row
      if(!validBar(bars[i]))row.since=i+1
      else if(i>row.since&&jump(bars[i-1],bars[i]))row.since=i
      if(i-row.since<50){complete=false;continue}
      const pick=signal(symbol,bars,i)
      if(pick&&(!lead||Math.abs(pick.pct)>Math.abs(lead.pick.pct)))lead={pick,bars,i}
    }
    if(i<50)continue
    if(!complete)skipped++
    else if(lead)events.push(lead)
    else quiet++
  }
  // Freeze every pick before reading forward prices.
  for(const {pick,bars,i} of events){
    let bad=Infinity
    for(let j=i+1;j<=Math.min(i+60,bars.length-1);j++){
      if(!validBar(bars[j])||jump(bars[j-1],bars[j])){bad=j;break}
    }
    pick.outcomes=eachPeriod(h=>bad<=i+h?{status:'invalid'}:evaluate(bars,i,h,{benchmarks:options.benchmarks,feeBps}))
  }
  const picks=events.map(e=>e.pick)
  const stats=list=>eachPeriod(h=>{
    const outcomes=list.map(p=>p.outcomes[h])
    return {...summarize(outcomes),invalid:outcomes.filter(x=>x.status==="invalid").length}
  })
  return {
    start:calendar[50]??null,end:calendar.length>50?calendar.at(-1):null,
    sessions:Math.max(0,calendar.length-50),universe:series.length,signals:picks.length,
    feeBps,quiet,skipped,horizons:stats(picks),
    byTrigger:Object.fromEntries(triggers.map(t=>[t,stats(picks.filter(p=>p.trigger===t))])),
    portfolio:eachPeriod(h=>simulate(events,calendar.length,h,feeBps/10000)),picks
  }
}
