type Candle = {day:string, open:number, high:number, low:number, close:number}
export const ma = [20,50,100,200]
export const colors = ['#ffffff','#45d477','#ffa63e','#ff5252']

export function chartWindow(bars:Candle[], span:number){
  // A shorter viewport must not reset the averages at its left edge.
  const prefix=[0]
  for(const b of bars)prefix.push(prefix[prefix.length-1]+b.close)
  const start=Math.max(0,bars.length-span)
  const visible=bars.slice(start)
  const series=[1,...ma].map(period=>visible.map((b,i)=>{
    const end=start+i+1
    return period===1?b.close:end<period?null:(prefix[end]-prefix[end-period])/period
  }))
  const canCandle=visible.length>0 && visible.every(b=>
    [b.open,b.high,b.low,b.close].every(Number.isFinite) &&
    b.low<=Math.min(b.open,b.close) && b.high>=Math.max(b.open,b.close))
  return {visible,series,canCandle}
}
