import assert from 'node:assert/strict'
import {test} from 'node:test'
import {news} from '../../lib/research13/news.mjs'
const now='2026-12-24T16:48:00.000Z', date='2026-12-23T18:30:00Z'
const env={APCA_API_KEY_ID:'mock-key-id',APCA_API_SECRET_KEY:'mock-secret-value'}
const rss=(...items)=>'<rss version="2.0"><channel>'+items.join('')+'</channel></rss>'
const entry=(title,publisher='Reuters',path='story',stamp=date)=>
  '<item><title><![CDATA['+title+']]></title><link>https://example.org/'+path+'</link><pubDate>'+stamp+'</pubDate>'+
  '<description>&lt;p&gt;DO-NOT-INCLUDE&lt;/p&gt;</description>'+(publisher?'<source url="https://example.org">'+publisher+'</source>':'')+'</item>'
const article=(overrides={})=>({headline:'Nvidia issues updated chip outlook',url:'https://benzinga.com/news/1',
  source:'Benzinga',symbols:['NVDA'],created_at:date,updated_at:date,content:'DO-NOT-INCLUDE',...overrides})
function run(google,yahoo='',articles=[],symbol='NVDA',keys=env){
  return news(symbol,now,keys,async href=>{
    switch(new URL(href).hostname){
      case 'news.google.com':return new Response(rss(google))
      case 'feeds.finance.yahoo.com':return new Response(rss(yahoo))
      case 'data.alpaca.markets':return Response.json({news:articles})
    }
  })
}
test('news credits two independent recent publishers and two channels, metadata only',async()=>{
  const v=await run(entry('NVIDIA &amp; AI stocks climb - Reuters'),entry('NVDA launches new architecture','','y'),[article()])
  assert.deepEqual([v.status,v.channels7d,v.families48h,v.unique7d],['ready',3,2,3])
  assert.ok(v.items.some(x=>x.title==='NVIDIA & AI stocks climb'))
  assert.ok(!JSON.stringify(v).includes('DO-NOT-INCLUDE'))
})
test('news limits requests, sends auth only to fixed Alpaca endpoint, and never follows redirects',async()=>{
  const calls=[]
  await news('V',now,env,async(url,options)=>{
    calls.push([new URL(url),options])
    return new Response('',{status:302,headers:{Location:'https://example.org'}})
  })
  assert.equal(calls.length,3)
  for(const [url,{headers,redirect}] of calls){
    assert.equal(redirect,'manual')
    if(url.hostname==='data.alpaca.markets'){
      assert.equal(url.pathname,'/v1beta1/news')
      assert.equal(url.searchParams.get('symbols'),'V')
      assert.equal(url.searchParams.get('include_content'),'false')
      assert.equal(url.searchParams.get('end'),'2026-12-24T16:32:00.000Z')
      assert.equal(headers['APCA-API-SECRET-KEY'],env.APCA_API_SECRET_KEY)
    }else assert.deepEqual(Object.keys(headers),['Accept'])
  }
})
test('news filters APCA tags, missing zones, future edits, stale and future stories',async()=>{
  const v=await run(entry('Nvidia results','Bloomberg','old','2026-12-17T16:47:59Z')+
    entry('Nvidia earnings','Reuters','bad','2026-12-23T16:00:00')+
    entry('Nvidia earnings','Reuters','bad','2026-12-24T16:48:01Z'),'',
    [article({symbols:['TSLA']}),article({updated_at:'2026-12-24T16:55:00Z'})])
  assert.equal(v.status,'missing')
})
test('news skips unrelated abbreviated tickers, non-investment visas and unsafe links',async()=>{
  const v=await run(entry('New H-1B visa applicants buy cards')+entry('Super Bowl V highlights in stock')+
    entry('Visa investor day for stockholders').replace('https://example.org','javascript:example.org')+
    entry('Visa payment volumes rise','AP','ok'),' ',[],'V')
  assert.deepEqual(v.items.map(x=>x.title),['Visa payment volumes rise'])
  const m=await run(entry('Boston MA announces new stock exchange')+entry('Mastercard credit losses rise','Reuters','ma'),' ',[],'MA')
  assert.deepEqual(m.items.map(x=>x.title),['Mastercard credit losses rise'])
})
test('news collapses syndicated headline variants and does not manufacture publisher depth',async()=>{
  const v=await run(entry('Nvidia announces new data center chip shipments this quarter','Reuters','a'),
    entry('Nvidia announces new data center chip shipments this quarter!','Bloomberg','b'))
  assert.deepEqual([v.status,v.channels7d,v.families48h,v.unique7d,v.duplicateCount],['partial',2,1,1,1])
  const x=await run(entry('Nvidia raises payout','WSJ','wsj'),entry('Nvidia shipments rise','Barron’s','b'))
  assert.equal(x.families48h,1)
})
test('news uses earliest timestamp for duplicate and preserves 7-day boundary',async()=>{
  const v=await run(entry('NVDA chip orders increase','Reuters','e','2026-12-17T16:48:00Z'),
    entry('NVDA chip orders increase','Reuters','later'),[article()])
  assert.deepEqual([v.status,v.unique7d,v.families48h],['partial',2,1])
})
test('news bounds sampled output while retaining publisher and channel proof',async()=>{
  const rows=Array.from({length:32},(_,i)=>entry('NVDA report '+i,'Reuters','s'+i,'2026-12-24T14:39:00Z')).join('')
  const v=await run(rows,'',[article()])
  assert.equal(v.items.length,12)
  assert.equal(v.status,'ready')
  assert.ok(v.items.some(p=>p.source==='alpaca'))
})
test('news sanitizes errors and reflected values, and tolerates missing credentials',async()=>{
  const r=await news('NVDA',now,env,async href=>href.includes('google')?new Response('throttle',{status:429}):
    href.includes('yahoo')?new Response('bad',{status:403}):Response.json({news:[article({headline:'NVDA '+env.APCA_API_SECRET_KEY})]}))
  assert.deepEqual(r.sources.map(s=>s.status),['throttled','denied','invalid'])
  assert.equal(JSON.stringify(r).includes(env.APCA_API_SECRET_KEY),false)
  const v=await run(entry('NVDA chip orders rise'),' ',[],'NVDA',{})
  assert.equal(v.sources.at(-1).status,'unavailable')
  assert.equal(v.status,'partial')
})
test('news rejects invalid responses, unsupported symbols and oversized input',async()=>{
  await assert.rejects(()=>news('constructor',now,{},()=>assert.fail()))
  await assert.rejects(()=>news('NVDA','2026-12-24',{},()=>assert.fail()))
  const r=await news('NVDA',now,env,async href=>new Response(href.includes('yahoo')?'x'.repeat(1024*1024+1):'<html>'))
  assert.ok(r.sources.every(s=>s.status==='invalid'))
})
test('all fifty fixed issuers resolve their own direct headline metadata',async()=>{
  const names={
    NVDA:'Nvidia',AAPL:'Apple',MSFT:'Microsoft',AMZN:'Amazon',GOOGL:'Alphabet',META:'Meta Platforms',
    TSLA:'Tesla',AVGO:'Broadcom',AMD:'Advanced Micro Devices',INTC:'Intel',QCOM:'Qualcomm',MU:'Micron',
    AMAT:'Applied Materials',LRCX:'Lam Research',ADI:'Analog Devices',TXN:'Texas Instruments',CSCO:'Cisco',ORCL:'Oracle',
    CRM:'Salesforce',IBM:'International Business Machines',ADBE:'Adobe',NFLX:'Netflix',COST:'Costco',WMT:'Walmart',HD:'Home Depot',
    NKE:'Nike',MCD:'McDonald’s',SBUX:'Starbucks',KO:'Coca-Cola',PEP:'PepsiCo',PG:'Procter & Gamble',JNJ:'Johnson & Johnson',
    PFE:'Pfizer',MRK:'Merck',ABBV:'AbbVie',LLY:'Eli Lilly',UNH:'UnitedHealth',JPM:'JPMorgan',BAC:'Bank of America',
    GS:'Goldman Sachs',V:'Visa',MA:'Mastercard',XOM:'ExxonMobil',CVX:'Chevron',CAT:'Caterpillar',GE:'GE Aerospace',
    BA:'Boeing',DIS:'Disney',CRH:'CRH',CTSH:'Cognizant'
  }
  assert.equal(Object.keys(names).length,50)
  for(const [ticker,name] of Object.entries(names)){
    const v=await run(entry(name+' stock climbs'),'',[],ticker,{})
    assert.equal(v.unique7d,1,ticker)
    assert.equal(v.status,'partial')
  }
})
