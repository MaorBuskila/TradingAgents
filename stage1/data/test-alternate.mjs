import {test} from 'node:test'
import assert from 'node:assert/strict'
import {alternate,corroborate} from './alternate.mjs'
const end='2026-12-24'
function previous(day){
 let date=Date.parse(day)
 do date-=86400000
 while([0,6].includes(new Date(date).getUTCDay())||new Date(date).toISOString().startsWith('2026-11-26'))
 return new Date(date).toISOString().slice(0,10)
}
const row=cells=>'<tr>'+cells.map(x=>'<td>'+x+'</td>').join('')+'</tr>'
let day=end
const chart='NVDA Nvidia stock NASDAQ 100 USD+0.0% NVDA Historical Prices <table><tr><th>Date (EST) Open High Low Close Change Volume Change Since Events</th></tr>'+
 Array.from({length:50},(_,j)=>{
   const r=row([day,100,102,98,100+j%2,'+1%','1,200','0%',''])
   day=previous(day)
   return r
 }).join('')+'</table>'
const investing='NVIDIA Corporation (NVDA) NASDAQ Currency in USD <table><tr><th>Date Close Adj. Close Open High Low Vol. Change %</th></tr>'+
 row(['Dec 24, 2026',100,88,100,102,98,'1K','0%'])+row(['Dec 23, 2026',101,89,100,102,98,'1K','1%'])+'</table>'
const get=body=>async()=>new Response(body)
test('two fixed requests and 50 contiguous closes, no adjusted price substitution',async()=>{
 const calls=[]
 const fetchPage=async(url,opts)=>{
   calls.push(url)
   assert.equal(opts.redirect,'error')
   return new Response(calls.length===1?chart:investing)
 }
 const x=await alternate(fetchPage,end,previous)
 assert.equal(x.history.length,50)
 assert.deepEqual(x.history.at(-1),{day:end,symbol:'NVDA',close:100})
 const y=await corroborate(fetchPage,x.history)
 assert.deepEqual(calls,[x.url,y.url])
})
test('reject stale dates, issuer and currency swaps, malformed bars and changed columns',async()=>{
 for(const page of [chart.replace('USD','EUR'),chart.replace('NVDA','NVDS'),chart.replace(end,'2026-12-23'),chart.replace('>102<','>92<'),chart.replace('Low Close','Low Adjusted')])
   await assert.rejects(alternate(get(page),end,previous))
})
test('fail closed on either confirmation conflict, bad issuer, missing dates or HTTP errors',async()=>{
 const {history}=await alternate(get(chart),end,previous)
 for(const page of [investing.replace('>100<','>88<'),investing.replace('>101<','>89<'),investing.replace('NVDA','NVDS'),investing.replace('Dec 23','Dec 22')])
   await assert.rejects(corroborate(get(page),history))
 await assert.rejects(corroborate(async()=>new Response(investing,{status:403}),history))
})
test('leading zero in single-digit Investing.com dates',async()=>{
 const page=investing.replace('Dec 24','Dec 09').replace('Dec 23','Dec 08')
 await corroborate(get(page),[{symbol:'NVDA',day:'2026-12-08',close:101},{symbol:'NVDA',day:'2026-12-09',close:100}])
})
test('extended collector fits both publisher checks and SEC fallback into nine requests',async()=>{
 const {collect}=await import('./collect.mjs')
 const calls=[]
 const input=await collect({extended:true,now:Date.parse('2026-12-26T00:00:00Z'),get:async url=>{
   calls.push(url)
   if(url.includes('chartexchange'))return new Response(chart)
   if(url.includes('investing.com'))return new Response(investing)
   return new Response('',{status:403})
 }})
 assert.equal(calls.length,9)
 assert.equal(input.dataQuality.requests,calls.length)
 assert.equal(input.dataQuality.mode,'unconfirmed')
 assert.equal(input.dataQuality.priceFinal,false)
 assert.equal(input.sources.prices.origin,'refresh')
 assert.equal(input.sources.sec.origin,'archive')
})
test('header caption, separate cells and decorative labels do not change OHLC order',async()=>{
 const html=chart.replace('<table>','<table><caption>NVDA</caption>').replace('Date (EST) Open High Low Close Change Volume Change Since Events','Date ( EST )</th><th>Open</th><th>High</th><th>Low</th><th>Close</th><th>Change</th><th>Volume</th><th>Change Since</th><th>Events')
 assert.equal((await alternate(get(html),end,previous)).history.length,50)
 await assert.rejects(alternate(get(html.replace('>Close<','>Adjusted close<')),end,previous))
})
