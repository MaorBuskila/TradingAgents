import {test} from 'node:test'
import assert from 'node:assert/strict'
import {collect,lastSession} from '../data/collect.mjs'
import {confirm} from './confirm.mjs'
import {validateInput} from '../integration/gate.mjs'

async function fixture(now='2026-12-28T23:01:00Z'){
 const input=await collect({get:async()=>{throw Error()},now:Date.parse(now)})
 const known=new Map(input.history50.map(b=>[b.day,b.close]))
 const prices=[]
 let d=input.dataQuality.expectedDay
 while(prices.length<50){
   prices.unshift([d,known.get(d)??123])
   d=lastSession(Date.parse(d+'T00:00:00Z'))
 }
 const s=input.sources.sec
 return {input,proof:{symbol:'NVDA',prices,confirmation:structuredClone(prices.slice(-2)),revenue:s.usd_millions.revenue,income:s.usd_millions.net_income,filing:s.url,retrievedAt:input.dataQuality.asOf}}
}
test('roll across Christmas and weekend without promoting host prices',async()=>{
 const {input,proof}=await fixture()
 const i=confirm(input,proof)
 assert.deepEqual(i.bars.map(b=>b.day),['2026-12-24','2026-12-28'])
 assert.equal(i.sources.archivedBars.date,'2026-12-24')
 assert.equal(i.sources.prices.date,'2026-12-28')
 assert.equal(i.dataQuality.priceFinal,false)
 assert.equal(validateInput(i).eligible,false)
 assert.equal(i.indicators.close_50_sma,proof.prices.reduce((a,x)=>a+x[1],0)/50)
})
test('reject missing overlap, holidays, duplicates, invalid closes and conflicts before mutation',async()=>{
 const {input,proof}=await fixture()
 const saved=structuredClone(input)
 for(const edit of [w=>w.prices[0][1]++,w=>w.prices[48][0]='2026-12-25',w=>w.prices[20]=w.prices[19],w=>w.confirmation[1][1]++,w=>w.prices[49][1]=w.confirmation[1][1]=0]){
   const w=structuredClone(proof)
   edit(w)
   assert.throws(()=>confirm(input,w))
   assert.deepEqual(input,saved)
 }
 const later=await fixture('2027-06-08T23:01:00Z')
 assert.throws(()=>confirm(later.input,later.proof),/overlap/)
})
test('matching web proof preserves verified worker prices and independent confirmation',async()=>{
 const {input,proof}=await fixture('2026-12-25T12:00:00Z')
 Object.assign(input.dataQuality,{mode:'verified',priceFinal:true})
 Object.assign(input.quality,{status:'ok',independentConfirmation:true})
 input.sources.prices.origin='refresh'
 const before=structuredClone(input)
 confirm(input,proof)
 assert.equal(input.dataQuality.priceFinal,true)
 assert.deepEqual(input.quality,before.quality)
 assert.deepEqual(input.history50,before.history50)
 assert.equal(validateInput(input).eligible,false)
})
