import test from 'node:test'
import assert from 'node:assert/strict'
import {SYMBOLS} from '../../lib/alpaca/adapter.mjs'
import {screen,supplement} from '../../lib/v18/context.mjs'

test('50-stock screen and selected research share a cutoff even during partial outages', async t=>{
  const now=Date.parse('2026-12-25T02:00:00Z')
  const time=hours=>new Date(now+hours*3600000).toISOString()
  const rows=SYMBOLS.map(symbol=>({symbol,pct:0,close:100,ma50:100,material:false,volRatio:1}))
  const initial={rows,day:'2026-12-24',covered:50,top:[],selected:null,gate:'Wait',trading_approved:false}
  const calls=[]
  t.mock.method(globalThis,'fetch',async url=>{
    const host=new URL(url).hostname
    calls.push(host)
    if(host==='data.alpaca.markets')return Response.json({news:[{
      symbols:['NVDA'],headline:'Nvidia cuts revenue guidance',url:'https://example.org/news',created_at:time(-1)
    }]})
    if(host==='hn.algolia.com')return Response.json({hits:[-1,1].map(i=>({
      created_at:time(i),author:'person'+i,comment_text:'Nvidia shares look expensive after this earnings forecast '+i
    }))})
    return new Response(null,{status:403})
  })
  const b=await screen({APCA_API_KEY_ID:'mock-key-123',APCA_API_SECRET_KEY:'mock-secret-123'},initial,now)
  assert.equal(b.rows.length,50)
  assert.equal(b.selected,'NVDA')
  assert.equal(b.context.comparison.without.news,null)
  assert.equal(b.top[0].stories[0].afterClose,true)
  assert.equal(calls.filter(h=>h==='data.sec.gov').length,1)
  const packet=await supplement({symbol:b.selected,roles:[],waitReasons:[],evidence:[],
    research:{gaps:['social'],eligible:[],asOf:time(2)}},b)
  assert.equal(packet.research.community.posts.items.length,1)
  assert.equal(packet.research.community.posts.items[0].publishedAt,time(-1))
  assert.ok(packet.evidence.some(e=>e.ref==='E14'))
  assert.ok(!packet.evidence.some(e=>e.ref==='E12'))
  assert.equal(b.trading_approved,false)
})
