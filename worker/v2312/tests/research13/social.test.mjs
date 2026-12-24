import test from 'node:test'
import assert from 'node:assert/strict'
import {social} from '../../lib/research13/social.mjs'
const asOf='2026-12-24T16:00:00.000Z', date='2026-12-24T15:55:00Z'
const tweet=(i,text='$NVDA bullish',author='did:plc:private'+i)=>({
  uri:'at://'+author+'/app.bsky.feed.post/'+i,author:{did:author},
  record:{$type:'app.bsky.feed.post',createdAt:date,text},indexedAt:date,
})
const mast=(i,body='I am bearish on $NVDA')=>({
  id:String(i),account:{id:'private'+i},content:'<p>'+body+'</p>',created_at:date,visibility:'public',
})
const hn=(i,body='I am bullish on $NVDA')=>({
  objectID:String(i),author:'private'+i,created_at:date,comment_text:body,
})
const n=(size,f)=>Array.from({length:size},(_,i)=>f(i))
function stub(b=[],m=[],h=[]){
  return async (url,init)=>{
    assert.equal(init.redirect,'error')
    assert.equal(init.credentials,'omit')
    assert.equal(init.method,'GET')
    assert.ok(init.signal)
    assert.deepEqual(init.headers,{Accept:'application/json'})
    const u=new URL(url)
    assert.equal(u.protocol,'https:')
    switch(u.hostname){
      case 'public.api.bsky.app': return Response.json({posts:b})
      case 'mastodon.social': return Response.json(m)
      case 'hn.algolia.com':return Response.json({hits:h})
      default:throw Error('unexpected host')
    }
  }
}
const go=(...args)=>social('NVDA',asOf,{key:'never-read'},stub(...args))
test('qualifies only with five votes on each of two networks, weights platforms evenly',async()=>{
  const r=await go(n(7,tweet),n(5,mast),n(4,hn))
  assert.equal(r.status,'ready')
  assert.equal(r.score,0)
  assert.equal(r.qualifyingPlatforms,2)
  assert.equal(r.authors,16)
  assert.equal(r.sources[0].bullish,7)
  assert.equal(r.sources[1].bearish,5)
  assert.equal(r.sources[2].bullish,4)
  assert.doesNotMatch(JSON.stringify(r),/never-read|private|I am bearish|did:plc|authorId/)
  assert.equal((await go(n(7,tweet),n(4,mast),n(4,hn))).score,null)
})
test('one identity, one vote and conflicts abstain',async()=>{
  const b=n(5,tweet)
  b.push(tweet(0),tweet(5,'$NVDA bullish',b[0].author.did),tweet(6,'$NVDA bearish',b[1].author.did))
  const r=await go(b,n(5,mast))
  assert.deepEqual([r.status,r.score,r.sources[0].authors,r.sources[0].conflicts,r.sources[0].duplicates],
    ['partial',null,4,1,3])
})
test('single-ticker declarations only, no news, mixed direction, boilerplate or polarity guesses',async()=>{
  const r=await go(['$NVDA $TSLA bullish','NVDA bullish','$NVDA is doing great','I am not bullish on $NVDA',
    'I am bearish on $NVDA but also bullish','Is $NVDA bullish?','Analysts bullish on $NVDA',
    'I am bullish on $NVDA after a really long pullback','I am bullish on $NVDA after a really long pullback']
    .map((t,i)=>tweet(i,t)))
  assert.equal(r.count,7)
  assert.equal(r.authors,1)
  assert.equal(r.score,null)
})
test('exclude out-of-window, unverified, bots, boosts and later edits',async()=>{
  const future='2026-12-24T16:00:00.100Z'
  const old='2026-12-23T16:00:00Z'
  const r=await go([{...tweet(1),indexedAt:future},{...tweet(2),uri:'wrong'},null],
    [{...mast(1),edited_at:future},{...mast(2),account:{id:'4',bot:true}},{...mast(3),reblog:{}},
      {...mast(4),visibility:'direct'}],
    [{...hn(1),created_at:old},{...hn(2),created_at:future},{}])
  assert.equal(r.status,'missing')
  assert.equal(r.authors,0)
})
test('isolated failed requests and bounded provider output',async()=>{
  const f=async url=>{
    if(url.includes('bsky.'))return new Response('never-leak',{status:403})
    if(url.includes('mastodon.'))return Response.json([mast(1)])
    throw Error('never-leak')
  }
  const r=await social('NVDA',asOf,{},f)
  assert.deepEqual(r.sources.map(s=>s.status),['http_403','ok','unreachable'])
  assert.doesNotMatch(JSON.stringify(r),/never-leak/)
  assert.equal(r.score,null)
  const bad=await social('NVDA',asOf,{},async()=>Response.json({untrusted:true}))
  assert.ok(bad.sources.every(s=>s.status==='invalid_response'))
  const huge=await social('NVDA',asOf,{},async()=>Response.json(['x'.repeat(1600000)]))
  assert.ok(huge.sources.every(s=>s.status==='too_large'))
})
test('invalid input never fetches',async()=>{
  let count=0
  for(const [s,t] of [['A/B',asOf],['NVDA','2026-12-24']])
    await assert.rejects(social(s,t,{},()=>count++),/invalid_request/)
  assert.equal(count,0)
})
test('restricted hashtags need explicit investing context, exact ticker and no competing symbols',async()=>{
  const r=await go([],[
    mast(1,'I am bullish on #NVDA #stocks'),mast(2,'I am bullish on #NVDA'),
    mast(3,'$NVDA bullish #AAPL'),mast(4,'$AAPL #NVDA #stocks bullish'),
    mast(5,'I am bullish on #NVDAX #NASDAQ'),mast(6,'I am bullish on #NVDA #TSLA #stocks'),
    mast(7,'#NVDA #bearish #investing'),mast(8,'I am bullish on #NVDA shares')
  ])
  assert.deepEqual([r.count,r.authors,r.sources[1].bullish,r.sources[1].bearish],[3,3,2,1])
  for(const sym of ['V','MA','CAT','COST','META','HD']){
    const bad=await social(sym,asOf,{},stub([],[mast(1,'I am bullish on #'+sym+' #stocks')]))
    assert.equal(bad.count,0)
  }
})
test('long copied posts cannot provide the same vote on two platforms',async()=>{
  const text='I am bullish on $NVDA stock after the last earnings release'
  const r=await go([tweet(1,text)],[mast(2,text.replace('$','#'))],[hn(3,text+'.')])
  assert.equal(r.authors,1)
  assert.equal(r.qualifyingPlatforms,0)
})
