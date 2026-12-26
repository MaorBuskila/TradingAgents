import test from 'node:test'
import assert from 'node:assert/strict'
import {quarter} from './quarter.mjs'
function source(form='10-Q',label='Sep 30, 2026'){
 const recent={form:[form],filingDate:['2026-11-01'],reportDate:['2026-09-30'],accessionNumber:['0001045810-26-000001'],primaryDocument:['nvda-20260930.htm']}
 return async url=>url.endsWith('.json')?'\nL0: '+JSON.stringify({cik:1045810,filings:{recent}}):
 'L88: Condensed Consolidated Statements of Income\n(In millions)\n||| Three Months Ended\n||| '+label+' ||| prior\nRevenue  ||| $ | 1,000 | 5\nNet income  ||| $ | 25 | 2'
}
test('read first quarterly column and stop on wrong period, amendment or annual report',async()=>{
 const p=await quarter(source())
 assert.equal(p.revenue,1000)
 assert.equal(p.income,25)
 await assert.rejects(quarter(source('10-Q','Sep 30, 2025')))
 for(const f of ['10-K','10-Q/A'])await assert.rejects(quarter(source(f)))
})
test('select a newly filed quarter over the previous filing, with changed amounts',async()=>{
 const older=source()
 const first=await quarter(older)
 const recent={form:['8-K','10-Q','10-Q'],filingDate:['2027-01-25','2027-01-21',first.date],
 reportDate:['2027-01-24','2026-12-31',first.period],accessionNumber:['unused','0001045810-27-000002',first.accession],
 primaryDocument:['unused','nvda-20261231.htm','nvda-20260930.htm']}
 const second=await quarter(async url=>{
   if(url.endsWith('.json'))return '\nL0: '+JSON.stringify({cik:1045810,filings:{recent}})
   assert.equal(url,'https://www.sec.gov/Archives/edgar/data/1045810/000104581027000002/nvda-20261231.htm')
   return (await source('10-Q','Dec 31, 2026')(url)).replace('1,000','1,250').replace('25 | 2','48 | 2')
 })
 assert.ok(second.period>first.period&&second.date>first.date)
 assert.deepEqual([second.revenue,second.income],[1250,48])
})
