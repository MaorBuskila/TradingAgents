import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {fromStored500} from './stored500.mjs'
import {previousSession} from './collect.mjs'
import {validateInput} from '../integration/gate.mjs'

const now=Date.parse('2026-12-26T06:00:00Z')
function fixture(edit=()=>{}){
 const bars=[]
 let day='2026-12-24'
 for(let i=500;i;i--){
   bars.unshift({day,open:i,high:i+1,low:i,close:i,volume:1000})
   day=previousSession(day)
 }
 edit(bars)
 const priceId=createHash('sha256').update(JSON.stringify(['NVDA','sip','raw',bars])).digest('hex')
 return [0,100,200,300,400].map(offset=>({symbol:'NVDA',source:'Alpaca SIP',basis:'raw',currency:'USD',timeframe:'1Day',priceId,
   offset,total:500,nextOffset:offset===400?null:offset+100,bars:bars.slice(offset,offset+100),priceFinal:false,trading_approved:false}))
}
test('stored pages reproduce the Dev identity and only four moving averages, offline',async t=>{
 const mock=t.mock.method(globalThis,'fetch',()=>assert.fail('unexpected provider call'))
 const pages=fixture()
 const first=pages[0].bars[0]
 pages[0].bars[0]=Object.fromEntries(Object.entries(first).reverse())
 const input=await fromStored500(pages,now)
 assert.equal(mock.mock.callCount(),0)
 assert.equal(input.priceId,pages[0].priceId)
 assert.deepEqual(input.indicators,{close_20_sma:490.5,close_50_sma:475.5,close_100_sma:450.5,close_200_sma:400.5})
 assert.equal(input.history50.length,500)
 assert.deepEqual(input.bars,input.history50.slice(-2))
 assert.equal(input.sources.sec.origin,'archive')
 assert.equal(input.dataQuality.requests,0)
 assert.equal(validateInput(input).eligible,false)
 assert.equal(input.dataQuality.priceFinal,false)
 assert.equal(previousSession('2025-01-10'),'2025-01-08')
})
test('reject incoherent pages, wrong instrument, tampered prices, stale sessions or unsafe flags',async()=>{
 for(const change of [p=>p.pop(),p=>p.reverse(),p=>p[1].offset++,p=>p[4].nextOffset=500,p=>p[1].bars.pop(),p=>p[2].symbol='AMD',
    p=>p[2].priceId='1'.repeat(64),p=>p[1].bars[3].volume++,p=>p[1].priceFinal=true,p=>p[2].trading_approved=true,p=>p[3].basis='split']){
   const pages=fixture()
   change(pages)
   await assert.rejects(fromStored500(pages,now))
 }
 await assert.rejects(fromStored500(fixture(),Date.parse('2026-12-28T23:00:00Z')),/session/)
})
test('recomputed digest cannot excuse duplicate dates, invalid candles or identity changes',async()=>{
 for(const edit of [a=>a[99].day=a[100].day,a=>a[50].volume=0,a=>a[400].high=1,a=>a[0].symbol='AMD']){
   await assert.rejects(fromStored500(fixture(edit),now))
 }
})
