// Validate an existing export against the connected store before using it.
// read must be the read-only get_stored_alpaca_bars adapter. A changed ID
// requires a complete refresh and a new validated host input.
import assert from 'node:assert/strict'
import {rank} from '../stage4a/daily.mjs'

export async function verify(rows,read,{historical=false,portfolioAsOf}={}){
  const {day}=rank(rows)[0]
  assert(portfolioAsOf && portfolioAsOf<=day,'portfolio unavailable at cutoff')
  const ids={}
  for(let i=0;i<rows.length;i+=5){
    await Promise.all(rows.slice(i,i+5).map(async r=>{
      const {symbol,priceId}=r
      const first=await read({symbol,offset:0})
      assert(first.symbol===symbol && first.priceId===priceId && first.total===500 &&
        first.source===r.source && first.basis===r.basis && first.timeframe===r.timeframe &&
        first.currency===r.currency && first.offset===0,'refresh required')
      ids[symbol]=priceId
    }))
  }
  return {ids,day,portfolioAsOf,historical,at:new Date().toISOString()}
}
