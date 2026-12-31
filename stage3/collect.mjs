// Inject only the read-only get_stored_alpaca_bars Dev tool.
import assert from 'node:assert/strict'
export async function collect(symbol,read){
  const first=await read({symbol,offset:0})
  const {priceId,source,basis,currency,timeframe,total}=first
  assert(priceId&&total===500)
  const bars=[]
  for(const offset of [0,200,300,400]){
    const p=offset===0?first:await read({symbol,offset,priceId})
    for(const [k,v] of Object.entries({symbol,priceId,source,basis,currency,timeframe,total,offset}))
      assert.equal(p[k],v,'mixed Dev page '+k)
    assert.equal(p.bars.length,100)
    if(offset)bars.push(...p.bars)
  }
  return {symbol,priceId,source,basis,currency,timeframe,bars}
}
