import test from 'node:test'
import assert from 'node:assert/strict'
import {macro} from '../../lib/v18/macro.mjs'
const now=Date.parse('2026-12-25T02:00:00Z')
const rows=Array.from({length:50},(_,i)=>({symbol:'S'+i,close:i<42?102:98,ma50:100}))
const rates=(date,two,ten)=>'<entry><d:NEW_DATE m:type="Edm.DateTime">'+date+'T00:00:00</d:NEW_DATE><d:BC_2YEAR>'+two+'</d:BC_2YEAR><d:BC_10YEAR>'+ten+'</d:BC_10YEAR></entry>'
const release=(host='www.federalreserve.gov',date='2026-12-18')=>'<item><title><![CDATA[FOMC statement]]></title><link>https://'+host+'/newsevents/pressreleases/monetary20261218a.htm</link><pubDate>'+date+'T19:00:00Z</pubDate></item>'
const bls={status:'REQUEST_SUCCEEDED',Results:{series:[{seriesID:'CUUR0000SA0',data:[
  {year:'2027',period:'M01',value:'990'},{year:'2026',period:'M13',value:'920'},
  {year:'2026',period:'M11',value:'309.0'},{year:'2025',period:'M11',value:'300'}]}]}}
test('Treasury curve, official Fed links and year-over-year CPI, no lookahead',async()=>{
 const result=await macro(rows,now,async(url,opt)=>{
   assert.equal(opt.redirect,'error')
   assert.equal(opt.headers.Authorization,undefined)
   if(url.includes('bls.gov'))return Response.json(bls)
   if(url.includes('federalreserve.gov'))return new Response(release()+release('example.org')+release(undefined,'2027-01-01'))
   return new Response(rates('2026-12-28',9,9)+rates('2026-12-23',4,4.27)+rates('2026-12-24',4.1,4.2))
 })
 assert.equal(result.rates.spreadBps,10)
 assert.equal(result.rates.change10yBps,-7)
 assert.equal(result.inflation.yoyPct,3)
 assert.equal(result.announcements.length,1)
 assert.equal(result.announcements[0].title,'FOMC statement')
 assert.equal(result.announcements[0].publishedAt,'2026-12-18T19:00:00.000Z')
 assert.equal(result.regime,'risk-on')
 assert.equal(result.breadth.abovePct,84)
 assert.equal(result.sources.length,3)
})
test('No inferred score on missing rates, stale releases or blocked sources',async()=>{
 const r=await macro(rows,now,async url=>{
   if(url.includes('bls.gov'))return Response.json(bls,{status:429})
   if(url.includes('federalreserve.gov'))throw Error('sensitive transport details')
   return new Response(rates('2026-12-15',3,3)+rates('2026-12-24','',''))
 })
 assert.equal(r.regime,'unknown')
 assert.equal(r.riskScore,null)
 assert.equal(r.rates,null)
 assert.equal(r.inflation,null)
 assert.ok(!JSON.stringify(r).includes('sensitive'))
 assert.equal(r.sources[1].status,'http_429')
})
test('year boundary loads both months and incomplete breadth stays unclassified',async()=>{
 const r=await macro(rows.slice(0,49),Date.parse('2027-01-05T02:00Z'),async url=>{
   if(url.endsWith('202701'))return new Response(rates('2027-01-04',4.5,4.2))
   if(url.endsWith('202612'))return new Response(rates('2026-12-31',4.3,4))
   return new Response('x'.repeat(524289))
 })
 assert.equal(r.rates.change10yBps,20)
 assert.equal(r.rates.spreadBps,-30)
 assert.equal(r.riskScore,null)
 assert.equal(r.sources[0].status,'unavailable')
})
test('failed BLS uses matched, fresh FRED CPIAUCNS pair and records both sources',async()=>{
 const raw='observation_date,CPIAUCNS\r\n2025-11-01,300.00\r\n2026-11-01,309.00\r\n2026-12-01,342'
 const run=csv=>macro(rows,now,async url=>url.includes('fred.stlouisfed.org')?new Response(csv):new Response('',{status:503}))
 const r=await run(raw)
 assert.deepEqual(r.inflation,{source:'fred',series:'CPIAUCNS',period:'2026-11',yoyPct:3})
 assert.equal(r.sources.find(x=>x.id==='bls').status,'http_503')
 assert.equal(r.sources.find(x=>x.id==='fred').status,'ok')
 assert.equal((await run(raw.replaceAll('-11-','-06-'))).inflation,null)
 assert.equal((await run(raw.replace('CPIAUCNS','CPIAUCSL'))).inflation,null)
 assert.equal((await run(raw.replace('300.00','.'))).inflation,null)
})
