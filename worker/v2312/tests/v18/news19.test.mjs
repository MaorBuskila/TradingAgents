import test from 'node:test'
import assert from 'node:assert/strict'
import {events} from '../../lib/v18/events.mjs'
const env={APCA_API_KEY_ID:'mock-id-1234',APCA_API_SECRET_KEY:'mock-secret-1234'}
const now=Date.parse('2026-12-24T21:00:00Z')
const rows=['NVDA','AMD','MSFT','KO','DIS'].map(symbol=>({symbol}))
const news=(symbol,company)=>({symbols:[symbol],headline:company+' cuts revenue guidance',
  url:'https://example.org/'+symbol,created_at:'2026-12-24T19:00:00Z'})
function submissions(symbol,cik){
  return Response.json({cik,tickers:[symbol],filings:{recent:{
    form:['8-K/A','8-K','8-K'],items:['2.02,9.01','5.02','5.02'],
    acceptanceDateTime:['2026-12-24T20:00:00Z','2026-12-19T20:00:00Z','2026-12-24T22:00:00Z'],
    filingDate:['2026-12-24','2026-12-19','2026-12-24'],
    accessionNumber:['0000000004-26-000001','0000000004-26-000002','0000000004-26-000003']
  }}})
}
test('one extra page for missing direct coverage and up to three paced issuer submissions',async()=>{
  const calls=[],targets=[]
  const result=await events(env,now,async(url,{headers})=>{
    const u=new URL(url)
    calls.push(u.hostname)
    if(u.hostname==='data.alpaca.markets'){
      const symbols=u.searchParams.get('symbols').split(',')
      if(symbols.length===50)return Response.json({news:[news('NVDA','Nvidia')],next_page_token:String(calls.length)})
      targets.push(...symbols)
      return Response.json({news:[news('AMD','AMD'),news('NVDA','Nvidia')]})
    }
    if(headers['APCA-API-SECRET-KEY'])calls.push('secret leaked')
    if(u.hostname==='www.sec.gov')return new Response(null,{status:403})
    if(u.pathname.includes('1045810'))return submissions('NVDA',1045810)
    if(u.pathname.includes('2488'))return submissions('NVDA',1045810)
    return submissions('MSFT',789019)
  },[...rows,...rows,{symbol:'XYZ'}])
  assert.equal(calls.length,8)
  assert.deepEqual(targets,['AMD','MSFT','KO','DIS'])
  const source=result.sources.find(s=>s.id==='sec-submissions')
  assert.equal(source.status,'partial')
  assert.equal(source.capped,true)
  assert.equal(source.count,2)
  assert.deepEqual(source.checks.map(s=>s.status),['ok','identity_mismatch','ok'])
  assert.equal(result.sources.find(s=>s.id==='alpaca-gap').count,1)
  assert.deepEqual(result.bySymbol.NVDA.map(x=>x.category),['8-K','guidance'])
  assert.equal(result.bySymbol.MSFT[0].form,'8-K/A')
  assert.equal(result.bySymbol.MSFT[0].score,96)
  assert.equal(result.bySymbol.AMD.length,1)
  assert.equal(result.bySymbol.AMD[0].category,'guidance')
})
test('SEC throttling stops extra lookups and keeps primary news',async()=>{
  let calls=0
  const r=await events(env,now,async url=>{
    calls++
    if(url.includes('www.sec.gov'))return new Response('<feed></feed>')
    if(url.includes('data.sec.gov'))return new Response(null,{status:429})
    return Response.json({news:[news('NVDA','Nvidia')]})
  },rows)
  assert.equal(calls,3)
  assert.equal(r.sources.at(-1).status,'throttled')
  assert.equal(r.sources.at(-1).checks.length,1)
  assert.equal(r.bySymbol.NVDA.length,1)
})
test('Atom rate limit prevents issuer requests, no extra page on failed bulk scan',async()=>{
  let calls=0
  const result=await events(env,now,async()=>{calls++;return new Response(null,{status:429})},rows)
  assert.equal(calls,2)
  assert.deepEqual(result.sources.map(s=>s.status),['throttled','throttled'])
})
