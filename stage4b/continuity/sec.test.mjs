import {test} from 'node:test'
import assert from 'node:assert/strict'
import {refreshSEC,decode} from './sec.mjs'

const day='2026-12-22',cik=123
const url='https://www.sec.gov/Archives/edgar/data/123/000000012326000001/abc-20260930.htm'
const idx='SEC Accession No. 0000000123-26-000001\nL1: Filing Date\nL2: \nL3: 2026-11-05\nL4: Period of Report\nL5: \nL6: 2026-09-30\nL7: 10-Q 【1†abc-20260930.htm】'
const doc=url+'\nL10: Three Months Ended 2026 2025 (in thousands)\nL11: Net revenue | 2,500,000 | 1,000,000 | 99,000,000'
const inputs={cik,symbol:'ABC',day,read:async u=>u.includes('submissions')?'unavailable':u===url?doc:idx}

test('unavailable submissions, stale search and successful secondary search',async()=>{
  const {fact}=await refreshSEC({...inputs,search:async q=>q.includes('abc-202609')?url:'unrelated'})
  assert.equal(fact.value,2500)
  assert.equal(fact.priorYearValue,1000)
})
test('reject substituted issuer, accession, units, fiscal columns and unavailable filings',()=>{
  for(const bad of [
    [124,url,idx,doc,day],[cik,url,idx.replace('26-000001','26-000002'),doc,day],
    [cik,url,idx,doc.replace('thousands','unknown'),day],
    [cik,url,idx,doc.replace('Three Months','Nine Months'),day],
    [cik,url,idx,doc,'2026-11-05'],[cik,url,idx,doc,'2027-09-15']
  ])assert.throws(()=>decode(...bad))
})
test('fail closed on amended latest filing',async()=>{
  const raw='L0: '+JSON.stringify({cik,tickers:['ABC'],filings:{recent:{form:['10-Q/A'],filingDate:['2026-12-01']}}})
  await assert.rejects(refreshSEC({...inputs,read:async()=>raw}),/amendment/)
})
