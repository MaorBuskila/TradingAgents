import {rank} from '../stage4a/daily.mjs'
import assert from 'node:assert/strict'

// Read-only connector injection. Never combine pages from different price IDs.
export async function refresh(symbols,read,{cutoff,portfolioAsOf}={}){
  assert(symbols.length===50&&new Set(symbols).size===50)
  const rows=[]
  for(let i=0;i<symbols.length;i+=5){
    const chunk=await Promise.all(symbols.slice(i,i+5).map(async symbol=>{
      const first=await read({symbol,offset:0})
      const {source,basis,currency,timeframe,priceId}=first
      assert(priceId&&first.symbol===symbol&&first.offset===0&&first.total===500)
      const bars=[]
      for(const offset of [100,200,300,400]){
        const page=await read({symbol,offset,priceId})
        for(const [key,value] of Object.entries({symbol,source,basis,currency,timeframe,priceId,offset,total:500}))
          assert.equal(page[key],value,'mixed Dev snapshot')
        assert.equal(page.bars.length,100)
        bars.push(...page.bars.filter(b=>!cutoff||b.day<=cutoff))
      }
      return {symbol,source,basis,currency,timeframe,priceId,bars:bars.slice(-300)}
    }))
    rows.push(...chunk)
  }
  const {day}=rank(rows)[0]
  if(cutoff)assert.equal(day,cutoff)
  const ids=Object.fromEntries(rows.map(r=>[r.symbol,r.priceId]))
  return {rows,refresh:{at:new Date().toISOString(),ids,day,historical:!!cutoff,portfolioAsOf}}
}
