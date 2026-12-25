import {test} from 'node:test'
import assert from 'node:assert/strict'
import {collect,lastSession,verifiedHistory} from './collect.mjs'
const now=Date.parse('2026-12-25T23:00:00Z')
test('weekend, holiday and embargo',()=>{
 assert.equal(lastSession(now),'2026-12-24')
 assert.equal(lastSession(Date.parse('2026-12-28T17:00:00Z')),'2026-12-24')
 assert.equal(lastSession(Date.parse('2026-12-24T22:59:59Z')),'2026-12-23')
 assert.equal(lastSession(Date.parse('2028-02-01T23:00:00Z')),null)
})
const fail=async()=>{throw Error('transient')}
test('provider outage cannot enable fresh pricing',async()=>{
 const x=await collect({get:fail,now})
 assert.equal(x.dataQuality.priceFinal,false)
 assert.equal(x.dataQuality.errors.validation,"price metadata unavailable")
 assert.equal(x.dataQuality.requests,4)
 assert.ok(Object.values(x.sources).every(s=>s.origin==='archive'))
 assert.equal(x.quality.status,'historical')
 assert.match(x.manifest,/^[0-9a-f]{64}$/)
})
test('independent DFF refresh and SEC accession checks',async()=>{
 const calls=[]
 const get=async(url,options)=>{
   calls.push(url)
   assert.equal(options.redirect,'error')
   assert.equal(options.method,'GET')
   if(url.includes('fredgraph'))return new Response('observation_date,DFF\n2026-12-23,4.11\n2026-12-25,7')
   if(url.includes('companyfacts'))return Response.json({cik:1})
   return fail()
 }
 const x=await collect({get,now})
 assert.equal(calls.length,4)
 assert.deepEqual(x.dataQuality.refreshed,['dff'])
 assert.equal(x.sources.dff.effective_pct,4.11)
 assert.equal(x.sources.sec.origin,'archive')
 assert.equal(x.dataQuality.errors.sec,'unverified filing')
})
function fixture(){
 const ts=[]
 for(let t=Date.parse('2027-12-31T23:00:00Z');ts.length<500;t-=86400000){
    const d=lastSession(t)
    assert.ok(d)
    if(ts.at(-1)!==Date.parse(d)/1000+14*3600)ts.push(Date.parse(d)/1000+14*3600)
 }
 const quote=Object.fromEntries(['open','close','low','high','volume'].map(k=>[k,Array(500).fill(100)]))
 const r={timestamp:ts.reverse(),indicators:{quote:[quote]},meta:{symbol:'NVDA',currency:'USD',exchangeTimezoneName:'America/New_York',dataGranularity:'1d'}}
 const y={chart:{result:[r]}}
 const n={data:{symbol:'NVDA',tradesTable:{rows:['12/31/2027','12/30/2027'].map(date=>({date,close:'$100'}))}}}
 return {r,y,n,quote}
}
test('500 aligned bars and matching prices',async()=>{
 const {y,n}=fixture()
 const get=async url=>url.includes('nasdaq')?Response.json(n):url.includes('yahoo')?Response.json(y):fail()
 const x=await collect({get,now:Date.parse('2027-12-31T23:30:00Z')})
 assert.equal(x.dataQuality.priceFinal,true)
 assert.equal(x.history50.length,500)
 assert.equal(x.indicators.close_200_sma,100)
 assert.equal(x.dataQuality.mode,'verified')
 assert.equal(x.sources.prices.origin,'refresh')
})
test('symbol, price disagreement, invalid candles and stale or duplicate dates fail closed',()=>{
 for(const change of [f=>f.r.meta.symbol='MSFT',f=>f.n.data.symbol='INTC',f=>f.n.data.tradesTable.rows[0].close='$101',f=>f.quote.close[0]=101,f=>f.r.timestamp[1]=f.r.timestamp[0],f=>f.r.timestamp.pop(),f=>f.quote.low[1]=null]){
  const f=fixture()
  change(f)
  assert.throws(()=>verifiedHistory(f.y,f.n,'2027-12-31'))
 }
})
