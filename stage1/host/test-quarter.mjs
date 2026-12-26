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
