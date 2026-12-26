// Dev research priority, in points. Direction is deliberately independent of priority.
// Adapted from stage2/data.mjs for raw OHLCV (no fixed issuer list or filing dependency).
import assert from 'node:assert/strict'

function validDay(s) {
  return typeof s === 'string' && /^\d{4}-\d\d-\d\d$/.test(s) &&
    Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0,10) === s
}
const mean = xs => xs.reduce((a,b)=>a+b,0)/xs.length
function ema(xs,n) {
  const out = [mean(xs.slice(0,n))]
  for (const x of xs.slice(n)) out.push(out.at(-1)+(x-out.at(-1))*2/(n+1))
  return out
}
function wilder14(xs) {
  return xs.slice(14).reduce((a,x)=>(13*a+x)/14,mean(xs.slice(0,14)))
}
function rank({symbol,priceId,bars,events=[]}) {
  assert(typeof symbol==='string' && /^[A-Z]{1,6}$/.test(symbol),'ticker')
  assert(typeof priceId==='string' && priceId.trim(),'price snapshot required')
  assert(Array.isArray(bars) && bars.length>=200, symbol+' needs 200 bars')
  let prev=''
  for (const {day,open,high,low,close,volume} of bars) {
    assert(validDay(day) && day>prev,symbol+' invalid or unordered dates')
    assert([open,high,low,close].every(x=>Number.isFinite(x)&&x>0) &&
      low<=Math.min(open,close) && high>=Math.max(open,close) &&
      Number.isSafeInteger(volume) && volume>=0,symbol+' invalid OHLCV '+day)
    prev=day
  }
  const {day,close,volume}=bars.at(-1)
  const prior=bars.slice(-21,-1)
  const baseline=mean(prior.map(b=>b.volume))
  assert(baseline>0,symbol+' missing volume baseline')
  const volumeRatio=volume/baseline
  const prices=bars.map(b=>b.close)
  const changePct=(close/prices.at(-2)-1)*100
  const delta=prices.slice(1).map((x,i)=>x-prices[i])
  const gain=wilder14(delta.map(x=>Math.max(x,0)))
  const loss=wilder14(delta.map(x=>Math.max(-x,0)))
  const rsi=gain+loss===0?50:100*gain/(gain+loss)
  const fast=ema(prices,12).slice(14)
  const line=ema(prices,26).map((x,i)=>fast[i]-x)
  const signal=ema(line,9)
  const macd=line.at(-1),macdSignal=signal.at(-1)
  const metrics={return20:100*(close/prices.at(-21)-1),close,changePct,volumeRatio,rsi,macd,macdSignal,
    high20:Math.max(...prior.map(b=>b.high)),low20:Math.min(...prior.map(b=>b.low))}
  for (const n of [20,50,100,200]) metrics['ma'+n]=mean(prices.slice(-n))
  assert(Object.values(metrics).every(Number.isFinite),'invalid metrics')
  let score=0
  const reasons=[]
  const add=(points,reason)=>{score+=points;reasons.push(reason)}
  if (Math.abs(changePct)>=3-1e-9) add(3,'price-move')
  if (volumeRatio>=1.5) add(2,'volume-spike')
  if (close>metrics.high20) add(2,'breakout')
  if (close<metrics.low20) add(2,'breakdown')
  if (rsi>=70 || rsi<=30) add(1,'rsi-extreme')
  if ((macd>macdSignal && line.at(-2)<=signal.at(-2)) ||
      (macd<macdSignal && line.at(-2)>=signal.at(-2))) add(1,'macd-cross')
  // Only dated, same-issuer evidence supplied by the host can affect priority.
  for (const kind of ['filing','news']) {
    if (events.some(e=>e.kind===kind && e.symbol===symbol && e.day===day &&
      typeof e.url==='string' && /^https:\/\/\S+/.test(e.url))) add(kind==='filing'?4:2,kind)
  }
  return {symbol,day,score,reasons,metrics}
}

export function scan(rows) {
  assert(Array.isArray(rows)&&rows.length,'empty panel')
  const ranked=rows.map(rank)
  assert(new Set(ranked.map(r=>r.symbol)).size===rows.length,'duplicate ticker')
  assert(ranked.every(r=>r.day===ranked[0].day),'mixed sessions')
  const sorted=ranked.map(r=>r.metrics.return20).sort((a,b)=>a-b)
  const mid=Math.floor(sorted.length/2)
  const median=(sorted[mid]+sorted[sorted.length-1-mid])/2
  for(const r of ranked)r.metrics.relative20=r.metrics.return20-median
  return ranked.sort((a,b)=>b.score-a.score ||
    Math.abs(b.metrics.changePct)-Math.abs(a.metrics.changePct) || a.symbol.localeCompare(b.symbol,'en'))
}
