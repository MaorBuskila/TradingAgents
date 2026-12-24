import {extra} from '../../lib/research13/extra.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
const asOf='2026-12-24T01:00:00Z'
const trad=(ticker='NVDA')=>({ticker,no_of_comments:27,sentiment:'Bullish',sentiment_score:0.131,raw:'never'})
const ape=(ticker='NVDA')=>({ticker,rank:1,mentions:'270',upvotes:'300',mentions_24h_ago:null,raw:'never'})
const page=(results=[],current_page=1,pages=1)=>({results,pages,current_page})
const mock=(t,a=page())=>async(url,init)=>{
  assert.equal(init.redirect,'error')
  assert.equal(init.credentials,'omit')
  assert.deepEqual(init.headers,{Accept:'application/json'})
  const u=new URL(url)
  assert.ok(['tradestie.com','apewisdom.io'].includes(u.hostname))
  const data=u.hostname==='tradestie.com'?t:typeof a==='function'?a(Number(url.split('/').at(-1))):a
  return data instanceof Response?data:Response.json(data)
}
test('provider daily query follows NY date, attention is current only, filter exact symbols',async()=>{
  const r=await extra(asOf,mock([trad(),trad('GOOG'),trad('SPY')],p=>page([ape(p===1?'NVDA':'AAPL')],p,2)))
  assert.equal(r.tradestie.day,'2026-12-23')
  assert.ok(r.tradestie.url.endsWith('date=2026-12-23'))
  assert.equal(r.tradestie.count,1)
  assert.equal(r.tradestie.bySymbol.NVDA.polarity,0.131)
  assert.equal(r.apewisdom.pagesRead,2)
  assert.equal(r.apewisdom.count,2)
  assert.equal(r.apewisdom.bySymbol.AAPL.mentions,270)
  assert.equal(r.apewisdom.bySymbol.AAPL.mentions24hAgo,null)
  assert.equal(r.apewisdom.bySymbol.MA,undefined)
  for(const s of [r.apewisdom,r.tradestie]){
    assert.equal(s.status,'ok')
    assert.ok(Number.isFinite(Date.parse(s.observedAt)))
    assert.equal(s.eligibleForScore,false)
    assert.equal(s.sourceTimestamp,null)
    assert.equal(s.pointInTimeVerified,false)
  }
  assert.doesNotMatch(JSON.stringify(r),/never/)
})
test('missing is not zero, neutral may genuinely equal zero',async()=>{
  const {tradestie:t,apewisdom:a}=await extra(asOf,mock([{...trad(),sentiment:'Neutral',sentiment_score:0}]))
  assert.equal(t.bySymbol.NVDA.polarity,0)
  assert.equal(t.bySymbol.AAPL,undefined)
  assert.equal(a.status,'empty')
  assert.deepEqual(a.bySymbol,{})
})
test('inconsistent scores, wrong day and duplicate symbols withheld',async()=>{
  const {tradestie:t,apewisdom:a}=await extra(asOf,mock([
    {...trad(),sentiment_score:-0.2},{...trad('V'),date:'2023-01-02'},trad('AAPL'),trad('AAPL'),trad('MU')
  ],p=>page([ape('COST'),ape(p===1?'MA':'NVDA')],p,2)))
  assert.deepEqual(Object.keys(t.bySymbol),['MU'])
  assert.equal(a.bySymbol.COST,undefined)
  assert.equal(t.status,'partial')
  assert.equal(a.status,'partial')
})
test('isolate HTTP errors and retain independently validated first page only',async()=>{
  const {tradestie:t,apewisdom:a}=await extra(asOf,mock(new Response('never',{status:403}),
    p=>p===1?page([ape()],p,3):new Response('never',{status:429})))
  assert.equal(t.status,'http_403')
  assert.equal(a.status,'partial')
  assert.equal(a.pagesRead,1)
  assert.deepEqual(a.issues,['http_429'])
  assert.doesNotMatch(JSON.stringify([t,a]),/never/)
})
test('bounded response, page count and invalid inputs',async()=>{
  const {tradestie:t,apewisdom:a}=await extra(asOf,mock(['n'.repeat(135000)],p=>page(p===1?[ape()]:[],p,500)))
  assert.equal(t.status,'too_large')
  assert.equal(a.pagesRead,10)
  assert.equal(a.status,'partial')
  await assert.rejects(extra('2026-12-24',()=>assert.fail()),/invalid_request/)
})
