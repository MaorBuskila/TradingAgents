import test from 'node:test'
import assert from 'node:assert/strict'
import {events} from '../../lib/v18/events.mjs'
const env={APCA_API_KEY_ID:'mock-id-1234',APCA_API_SECRET_KEY:'mock-secret-1234'}
const now=Date.parse('2026-12-24T20:00:00Z')
const article={headline:'Nvidia cuts its revenue guidance',url:'https://example.com/nvidia?utm_source=rss',symbols:['NVDA'],created_at:'2026-12-24T18:00:00Z'}
const atom='<feed><entry><title>8-K - NVIDIA CORP (0001045810) (Filer)</title><updated>2026-12-24T12:00:00-05:00</updated><id>urn:tag:0001045810-26-000100</id><summary>Item 2.02</summary></entry></feed>'
const feeds=(news,xml=atom)=>async url=>url.includes('www.sec.gov')?new Response(xml):Response.json({news})
test('bounded bulk screening, SEC CIK matching, issuer dedup and isolated headers',async()=>{
 const requests=[]
 const r=await events(env,now,async(url,opts)=>{
   requests.push([new URL(url),opts])
   if(url.includes('www.sec.gov'))return new Response(atom)
   return Response.json({news:[article,{...article,url:'https://example.com/second'}],next_page_token:String(requests.length)})
 })
 assert.equal(requests.length,4)
 for(const [u,opts] of requests){
   assert.equal(opts.redirect,'error')
   if(u.hostname==='data.alpaca.markets'){
     assert.equal(u.searchParams.get('symbols').split(',').length,50)
     assert.equal(opts.headers['APCA-API-SECRET-KEY'],env.APCA_API_SECRET_KEY)
   }else assert.equal(opts.headers['APCA-API-SECRET-KEY'],undefined)
 }
 assert.equal(r.sources[0].capped,true)
 assert.equal(Object.keys(r.bySymbol).length,50)
 assert.deepEqual(r.bySymbol.NVDA.map(x=>x.category),['guidance','8-K'])
 assert.equal(r.bySymbol.NVDA[0].url,'https://example.com/nvidia')
 assert.deepEqual(r.bySymbol.NVDA[1].items,['2.02'])
 assert.equal(r.bySymbol.AMD.length,0)
})
test('future edits, stale items, unrelated tags and unsafe links excluded, only three retained',async()=>{
 const rows=[{updated_at:'2026-12-25T00:00:00Z'},{created_at:'2026-12-15T01:00:00Z'},{url:'javascript:void(0)'},{headline:'Some unrelated firm cuts guidance'},{headline:'Nvidia '+env.APCA_API_KEY_ID+' cuts guidance'}].map(v=>({...article,...v}))
 for(let i=0;i<6;i++)rows.push({...article,headline:'Nvidia outlook '+i,url:'https://example.com/'+i})
 const r=await events(env,now,feeds(rows,'<feed></feed>'))
 assert.equal(r.bySymbol.NVDA.length,3)
 assert.equal(r.sources[0].count,6)
 assert.ok(r.bySymbol.NVDA.every(x=>x.category==='other'))
})
test('sector spillover is labelled context and never attributed to peers directly',async()=>{
 const r=await events(env,now,feeds([{...article,headline:'Nvidia hit by new chip export controls'}]))
 const peer=r.bySymbol.AMD[0]
 assert.equal(peer.origin,'NVDA')
 assert.equal(peer.related,true)
 assert.equal(peer.category,'regulation')
 assert.ok(peer.score<=55)
 assert.equal(r.bySymbol.BAC.length,0)
})
test('no secrets or uncaught errors on blocked feeds and malformed content',async()=>{
 const r=await events(env,now,async url=>{if(url.includes('www.sec.gov'))return new Response('stop',{status:403});throw Error(env.APCA_API_SECRET_KEY)})
 assert.deepEqual(r.sources.map(s=>s.status),['unavailable','denied'])
 assert.ok(!JSON.stringify(r).includes(env.APCA_API_SECRET_KEY))
 const empty=await events({},now,feeds([],'<html></html>'))
 assert.deepEqual(empty.sources.map(s=>s.status),['missing_credentials','invalid'])
})
