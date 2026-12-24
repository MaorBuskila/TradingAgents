import {test} from 'node:test'
import assert from 'node:assert/strict'
import {filings} from '../../lib/research13/filings.mjs'

const env={SEC_USER_AGENT:'TradingAgents Research MaorBuskila https://github.com/MaorBuskila/TradingAgents/issues'}
const now='2026-12-24T16:48:00Z',periodEnd='2026-09-30'
const symbols={NVDA:1045810,IBM:51143,XOM:2115436,CRH:849395,BAC:70858,GS:886982,JPM:19617}
function setup(symbol='NVDA'){
  const cik=symbols[symbol]
  const record={form:'10-Q',filingDate:'2026-11-02',reportDate:periodEnd,accessionNumber:'0001234567-26-000006',
    acceptanceDateTime:'2026-11-02T20:15:00.000Z',primaryDocument:'doc-20260930.htm'}
  const sub={cik:String(cik).padStart(10,'0'),tickers:[symbol],filings:{recent:Object.fromEntries(
    Object.entries(record).map(([k,v])=>[k,[v]]))}}
  const base={accn:record.accessionNumber,form:record.form,filed:record.filingDate,end:periodEnd,fp:'Q3',fy:2026}
  const units=(val,start,unit='USD')=>({units:{[unit]:[{...base,start,val}]}})
  const q='2026-07-01',y='2026-01-01'
  const gaap={NetIncomeLoss:units(-15,q),Revenues:units(417,q),Assets:units(1112),
    NetCashProvidedByUsedInOperatingActivities:units(237,y),
    EarningsPerShareDiluted:units(-0.28,q,'USD/shares'),InterestIncomeExpenseNet:units(9,q)}
  const cf={cik,facts:{'us-gaap':gaap}}
  const requests=[]
  const fake=async(url,options)=>{
    requests.push({url,options})
    return Response.json(url.includes('/submissions/')?sub:cf)
  }
  return {requests,sub,recent:sub.filings.recent,gaap,cf,run:(date=now,agent=env,fetchImpl=fake)=>filings(symbol,date,agent,fetchImpl)}
}

test('latest accession only, explicit units, calendar spans, read-only SEC origins and public contact',async()=>{
  const {run,gaap,requests}=setup()
  const row=gaap.NetIncomeLoss.units.USD[0]
  gaap.NetIncomeLoss.units.USD.push({...row,start:'2026-01-01',val:99},{...row,accn:'0001234567-26-000005',val:86})
  const r=await run()
  assert.equal(r.status,'ready')
  assert.equal(r.comparable,false)
  assert.deepEqual(requests.map(x=>x.url),['https://data.sec.gov/submissions/CIK0001045810.json',
    'https://data.sec.gov/api/xbrl/companyfacts/CIK0001045810.json'])
  assert.ok(requests.every(({options:o})=>o.redirect==='manual'&&o.headers['User-Agent']===env.SEC_USER_AGENT))
  assert.equal(r.facts.netIncome.value,-15)
  assert.equal(r.facts.netIncome.periodStart,'2026-07-01')
  assert.equal(r.facts.operatingCashFlow.periodStart,'2026-01-01')
  assert.equal(r.facts.assets.periodStart,null)
  assert.equal(r.facts.eps.unit,'USD/shares')
  assert.equal(r.ageDays,85)
  assert.equal(r.filing.url,'https://www.sec.gov/Archives/edgar/data/1045810/000123456726000006/doc-20260930.htm')
})
test('IBM and CRH issuer-specific figures, missing debt stays absent',async()=>{
  for(const s of ['IBM','CRH']){
    const ctx=setup(s)
    const packet=await ctx.run()
    assert.equal(packet.status,'ready')
    assert.equal(packet.facts.revenue.concept,'us-gaap:Revenues')
    assert.ok(!packet.facts.debt&&!packet.facts.fcf)
    ctx.gaap.NetIncomeLoss.units.USD[0].filed='2026-10-31'
    assert.equal((await ctx.run()).status,'partial')
  }
})
test('bank net interest is never treated as consolidated revenue',async()=>{
  for(const s of ['BAC','GS','JPM']){
    const r=await setup(s).run()
    assert.equal(r.facts.revenue,undefined)
    assert.equal(r.facts.netInterestIncome.value,9)
    assert.equal(r.scope,'bank_single_filing')
  }
})
test('XOM successor mapping never carries prior issuer financials',async()=>{
  const c=setup('XOM')
  const r=await c.run()
  assert.equal(r.status,'ready')
  assert.equal(r.cik,'0002115436')
  assert.equal(r.predecessor.cik,'0000034088')
  assert.equal(r.predecessor.inherited,false)
  assert.equal((await c.run('2026-06-30T22:00:00Z')).status,'missing')
  c.cf.cik=34088
  const invalid=await c.run()
  assert.equal(invalid.status,'partial')
  assert.deepEqual(invalid.facts,{})
  c.sub.cik='0000034088'
  assert.equal((await c.run()).status,'missing')
})
test('missing contact, invalid ticker or ambiguous cutoff makes no network request',async()=>{
  let n=0
  const get=async()=>{n++}
  for(const ua of ['', 'x\r\nContact: x@example.org','Research Admin+99@users.noreply.github.com']){
    const r=await filings('IBM',now,{SEC_USER_AGENT:ua},get)
    assert.deepEqual(r.issues,['contact_required'])
  }
  for(const sym of ['__proto__','NVDA?data','nvda'])await assert.rejects(filings(sym,now,env,get))
  await assert.rejects(filings('IBM','2026-12-23',env,get))
  assert.equal(n,0)
})
test('future acceptance, invalid UTC, ticker changes or unsafe document fail closed',async()=>{
  for(const [key,value] of [['primaryDocument','../../e.html'],['acceptanceDateTime','2026-12-24T16:49:00Z'],
    ['acceptanceDateTime','2026-12-23T19:00:00'],['filingDate','2026-12-25']]){
    const c=setup()
    c.recent[key][0]=value
    assert.equal((await c.run()).status,'missing')
    assert.equal(c.requests.length,1)
  }
  const c=setup()
  c.sub.tickers=['AAPL']
  assert.equal((await c.run()).status,'missing')
})
test('wrong units, accession, quarter-only cashflow, conflicts or stale reports are not ready',async()=>{
  for(const mutate of [g=>delete g.NetIncomeLoss.units.USD,g=>g.Assets.units.USD[0].accn='0001111111-26-000007',
    g=>g.NetCashProvidedByUsedInOperatingActivities.units.USD[0].start='2026-07-01',
    g=>g.Assets.units.USD.push({...g.Assets.units.USD[0],val:1})]){
    const c=setup()
    mutate(c.gaap)
    assert.equal((await c.run()).status,'partial')
  }
  const c=setup()
  assert.equal((await c.run('2027-05-11T00:00:00Z')).status,'partial')
  c.recent.form[0]='10-Q/A'
  assert.ok((await c.run()).issues.includes('amendment_needs_review'))
})
test('annual 10-K requires full fiscal-year duration',async()=>{
  const c=setup()
  c.recent.form[0]='10-K'
  for(const g of Object.values(c.gaap)){
    const row=Object.values(g.units)[0][0]
    row.form='10-K'
    row.fp='FY'
    if(row.start)row.start='2025-10-01'
  }
  const r=await c.run()
  assert.equal(r.status,'ready')
  assert.equal(r.facts.netIncome.basis,'fiscal_year')
  c.gaap.NetIncomeLoss.units.USD[0].start='2026-07-01'
  assert.equal((await c.run()).status,'partial')
})
test('provider errors never return content and require no redirects or extra calls',async()=>{
  for(const [status,err] of [[302,'unavailable'],[403,'denied'],[404,'not_found'],[429,'throttled'],[502,'unavailable'],[200,'oversize']]){
    let n=0
    const r=await filings('NVDA',now,env,async()=>{n++;return new Response('not exposed',{status,headers:{'content-length':'999999999'}})})
    assert.equal(n,1)
    assert.equal(r.status,'missing')
    assert.equal(r.sources[0].status,err)
    assert.ok(!JSON.stringify(r).includes('not exposed'))
  }
})
