import test from 'node:test'
import assert from 'node:assert/strict'
import {recent8K,filings} from '../../lib/research13/filings.mjs'
import {enrich} from '../../lib/research13/supplement.mjs'
const asOf='2026-12-24T17:00:00Z'
function sub(){
  const dates=['20','22','19','23','23','24','15','21']
  const recent={
    form:dates.map((_,i)=>i===3?'8-K/A':'8-K'),
    items:dates.map(()=> '2.02,9.01,2.02,garbage'),
    acceptanceDateTime:dates.map(d=>'2026-12-'+d+'T16:04:01-05:00'),
    filingDate:dates.map(d=>'2026-12-'+d),
    accessionNumber:dates.map(d=>'0001045810-26-0000'+d)
  }
  return {cik:'0001045810',tickers:['NVDA'],filings:{recent}}
}
test('issuer-scoped SEC current reports observe cutoff, lookback, amendment and item boundaries',()=>{
  const data=sub()
  const notices=recent8K(data,'NVDA',asOf)
  assert.deepEqual(notices.map(n=>n.filed),['2026-12-23','2026-12-22','2026-12-21'])
  assert.equal(notices[0].form,'8-K/A')
  assert.deepEqual(notices[0].items,['2.02','9.01'])
  assert.equal(notices[0].url,'https://www.sec.gov/Archives/edgar/data/1045810/000104581026000023/0001045810-26-000023-index.htm')
  assert.deepEqual(recent8K({...data,cik:'1'},'NVDA',asOf),[])
  assert.deepEqual(recent8K({...data,tickers:['AMD']},'NVDA',asOf),[])
  data.filings.recent.form=data.filings.recent.form.map((_,i)=>i===6?'8-K':'10-Q')
  assert.deepEqual(recent8K(data,'NVDA',asOf),[])
})
test('current notices survive missing quarterly reports and financial fallback with no extra requests',async()=>{
  let calls=0
  const f=await filings('NVDA',asOf,{SEC_USER_AGENT:'TradingAgents Dev research https://github.com/MaorBuskila/TradingAgents/issues'},async()=>{
    calls++;return Response.json(sub())
  })
  assert.equal(calls,1)
  assert.equal(f.status,'missing')
  assert.equal(f.recent8K.length,3)
  const packet=enrich({symbol:'NVDA',filings:f,news:{status:'missing',items:[]},asOf,captured:asOf},
    {sec:{NVDA:{cik:f.cik,status:'ready',recent8K:[]}},asOf})
  assert.equal(packet.filings.status,'ready')
  assert.deepEqual(packet.filings.recent8K,f.recent8K)
})
