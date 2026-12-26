import test from 'node:test'
import assert from 'node:assert/strict'
import {selectFiling,verifyFiling,filingUrl} from './filing.mjs'
import {documents} from './fallback.mjs'

// Synthetic records with two eligible periods. No network or private archive.
const first={form:'10-Q',start:'2026-07-27',end:'2026-10-25',filed:'2026-12-09',accn:'0001045810-26-000101'}
const next={form:'10-Q',start:'2027-01-25',end:'2027-04-25',filed:'2027-05-25',accn:'0001045810-27-000088'}
const amounts=(record,r)=>({...record,val:r*1e6})
const facts=()=>({cik:1045810,facts:{'us-gaap':{
 Revenues:{units:{USD:[amounts(first,10),amounts(next,20)]}},
 NetIncomeLoss:{units:{USD:[amounts(first,3),amounts(next,-2)]}}
}}})
const retrievedAt='2027-05-26T00:00:00Z'
const old={url:documents.publicReport,period:first.end,date:first.filed,usd_millions:{revenue:10,net_income:3}}
const proof={retrievedAt,filing:'https://www.sec.gov/Archives/edgar/data/1045810/000104581027000088/nvda-20270425.htm',
 accession:next.accn,period:next.end,revenue:20,income:-2}
test('the next 10-Q becomes eligible only after the date-only cutoff',()=>{
 const earlier=selectFiling(facts(),next.filed,old)
 assert.equal(earlier.documentUrl,old.url)
 const sec=selectFiling(facts(),retrievedAt,old)
 assert.equal(sec.documentUrl,proof.filing)
 assert.equal(verifyFiling({sec,secArchive:old},proof).accession,next.accn)
})
test('legacy proof confirms only the archived filing',()=>{
 const legacy={retrievedAt,filing:old.url,revenue:10,income:3}
 assert.equal(verifyFiling({sec:old},legacy).accession,first.accn)
 assert.throws(()=>verifyFiling({sec:selectFiling(facts(),retrievedAt),secArchive:old},legacy))
})
test('reject foreign or malformed identity, URL, cutoff and conflicting amounts',()=>{
 const sec=selectFiling(facts(),retrievedAt)
 for(const patch of [{filing:proof.filing+'?x'},{accession:first.accn},{period:first.end},{accession:undefined},{income:2},{revenue:1},{retrievedAt:next.filed}])
   assert.throws(()=>verifyFiling({sec},{...proof,...patch}))
 assert.throws(()=>filingUrl('0001111111-27-000088',next.end))
 assert.throws(()=>filingUrl(next.accn,'2027-02-30'))
 assert.throws(()=>verifyFiling({sec:{...sec,documentUrl:old.url}},proof))
})
test('reject conflicting facts and income from another filing',()=>{
 for(const patch of [{accn:first.accn},{filed:'2027-05-23'},{start:'2027-01-26'}]){
  const data=facts()
  Object.assign(data.facts['us-gaap'].NetIncomeLoss.units.USD[1],patch)
  assert.throws(()=>selectFiling(data,retrievedAt))
 }
 const data=facts()
 data.facts['us-gaap'].Revenues.units.USD.push(amounts(next,22))
 assert.throws(()=>selectFiling(data,retrievedAt))
})

import {selectSubmission,secHeaders} from './filing.mjs'
import {publicReport} from './fallback.mjs'
const submissions=()=>({cik:'0001045810',filings:{recent:{
 form:['10-Q','10-Q'],filingDate:[first.filed,next.filed],reportDate:[first.end,next.end],
 accessionNumber:[first.accn,next.accn],primaryDocument:['nvda-20261025.htm','nvda-20270425.htm']
}}})
const html='NVIDIA Corporation NVDA 10-Q Condensed Consolidated Statements of Income (In millions, except per share data) (Unaudited) Three Months Ended Apr 25, 2027 Apr 26, 2026 Revenue $ 20 and Net income $ 2 end'
test('SEC submissions select a new 10-Q and bind the HTML period',()=>{
 assert.match(secHeaders['User-Agent'],/TradingAgents/)
 assert.equal(selectSubmission(submissions(),next.filed,old).documentUrl,old.url)
 const metadata=selectSubmission(submissions(),retrievedAt,old)
 assert.equal(metadata.documentUrl,proof.filing)
 const sec=publicReport(html,retrievedAt,old,metadata)
 assert.equal(verifyFiling({sec},{...proof,income:2}).accession,next.accn)
 assert.throws(()=>publicReport(html.replace('Apr 25','Apr 24'),retrievedAt,old,metadata))
})
test('reject third-party document names, wrong issuer and inconsistent metadata',()=>{
 for(const mutate of [x=>x.cik=1,x=>x.filings.recent.primaryDocument[1]='https://example.org/',x=>x.filings.recent.reportDate.pop()]){
  const x=submissions()
  mutate(x)
  assert.throws(()=>selectSubmission(x,retrievedAt,old))
 }
})
