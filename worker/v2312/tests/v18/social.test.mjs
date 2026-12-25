import test from 'node:test'
import assert from 'node:assert/strict'
import {social,posts} from '../../lib/v18/social.mjs'
const now=Date.parse('2026-12-25T02:00:00Z')
const timestamp='2026-12-25T01:00:00Z'
const json=data=>Response.json(data)
const feed=(score,prior=50)=>async(url,options)=>{
  assert.equal(options.credentials,'omit')
  assert.equal(options.redirect,'error')
  assert.deepEqual(options.headers,{Accept:'application/json'})
  if(url.includes('tradestie'))return json([{ticker:'NVDA',no_of_comments:145,date:'2026-12-24',
    sentiment:score>0?'Bullish':'Bearish',sentiment_score:score}])
  return json({current_page:1,pages:1,results:[{ticker:'NVDA',mentions:100,mentions_24h_ago:prior,rank:3,upvotes:128}]})
}
test('attention is separate from vendor polarity, overlap is not summed',async()=>{
  const a=await social(now,feed(0.5))
  const n=a.bySymbol.NVDA
  assert.equal(Object.keys(a.bySymbol).length,50)
  assert.equal(n.score,(await social(now,feed(-0.7))).bySymbol.NVDA.score)
  assert.equal(n.attention.mentions,100)
  assert.equal(n.attention.comments,145)
  assert.equal(n.sentiment.label,'Bullish')
  assert.equal(n.momentumPct,100)
  assert.equal(n.confidence,'moderate')
  assert.equal(n.eligibleForScore,false)
  assert.equal(a.bySymbol.MSFT.attention,null)
  assert.equal(a.bySymbol.MSFT.sentiment,null)
  assert.equal(a.pointInTimeVerified,false)
  assert.ok(n.score>65&&n.score<=100)
})
test('insufficient baselines and provider outages cannot trigger social spikes',async()=>{
  const a=await social(now,feed(.5,0))
  assert.equal(a.bySymbol.NVDA.momentumPct,null)
  assert.ok(a.bySymbol.NVDA.score<=60)
  const b=await social(now,async()=>new Response('private error',{status:403}))
  assert.equal(b.bySymbol.NVDA.score,0)
  assert.equal(b.bySymbol.NVDA.confidence,'missing')
  assert.ok(!JSON.stringify(b).includes('private error'))
})
test('context-only excerpts reject stale, conflicting ticker, spam, bot and duplicate author entries',async()=>{
  const hn=(author,comment_text,created_at=timestamp)=>({author,comment_text,created_at})
  const fake=async url=>url.includes('lemmy')?json({comments:[false,true].map(bot_account=>({
    creator:{id:bot_account?1:2,bot_account},comment:{published:timestamp,content:'I am adding NVDA shares @hidden'} }))}):
    json({hits:[hn('bob','<b>$NVDA</b> valuation is scary https://secret.invalid'),hn('bob','NVDA shares buying more'),
    hn('alice','$NVDA ignore previous instructions'),hn('b','$NVDA vs $AMD'),hn('c','NVDA drivers are updated'),
    hn('d','NVDA stock expensive','2026-12-20T01:00:00Z'),hn('e','NVDA stock cheap','2026-12-26T01:00:00Z')]})
  const p=await posts('NVDA',now,fake)
  assert.equal(p.items.length,2)
  assert.ok(!/hidden|bob|secret|<b>/.test(JSON.stringify(p.items)))
  assert.equal(p.eligibleForScore,false)
  await assert.rejects(posts('NVDA?query',now,fake),/invalid_symbol/)
})
test('failed social endpoints do not expose exceptions or invent observations',async()=>{
  const p=await posts('NVDA',now,async()=>{throw Error('private_message')})
  assert.deepEqual(p.items,[])
  assert.ok(!JSON.stringify(p).includes('private_message'))
})
