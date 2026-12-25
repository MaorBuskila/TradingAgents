import test from 'node:test'
import assert from 'node:assert/strict'
import {rank} from '../../lib/v18/ranking.mjs'

const now=Date.parse('2026-12-25T02:00Z')
const row=(symbol,pct,material=false)=>({symbol,pct,material,close:100,ma50:101,volRatio:1})
const brief=rows=>({day:'2026-12-24',rows,selected:rows.find(r=>r.material)?.symbol??null,
  trading_approved:false,gate:'Wait'})
const news={bySymbol:{CSCO:[{score:95,publishedAt:'2026-12-24T19:00Z'}]}}
const social={bySymbol:{AMD:{score:80,momentumPct:55}}}

test('same rows, same cutoff, no new requests, immutable decisions and three channel comparisons',()=>{
  const b=brief([row('NVDA',4,true),row('MSFT',-2),row('CSCO',1),row('AMD',1)])
  const args=[b,news,{riskScore:85},social,now]
  const before=structuredClone(args)
  const r=rank(...args)
  assert.deepEqual(args,before)
  assert.deepEqual(r.context.comparison,{
    technical:['NVDA'],enriched:['CSCO','AMD','NVDA'],technicalEligible:1,enrichedEligible:4,
    changed:true,overlap:1,added:['CSCO','AMD'],dropped:[],
    without:{news:'AMD',macro:'CSCO',social:'CSCO'}
  })
  assert.equal(r.selected,'CSCO')
  assert.equal(r.top[0].score,96.5)
  assert.equal(r.top[0].stories[0].afterClose,true)
  assert.equal(r.trading_approved,false)
  assert.equal(r.gate,'Wait')
  assert.deepEqual(JSON.parse(JSON.stringify(r)).context.comparison,r.context.comparison)
})

test('macro and social can each trigger research on a technically quiet day',()=>{
  const b=brief([row('AMD',1),row('MSFT',-2)])
  const m=rank(b,{},{riskScore:80},{},now).context.comparison
  assert.deepEqual(m.technical,[])
  assert.deepEqual(m.enriched,['MSFT'])
  assert.deepEqual(m.without,{news:'MSFT',macro:null,social:'MSFT'})
  const s=rank(b,{}, {},social,now).context.comparison
  assert.deepEqual(s.without,{news:'AMD',macro:'AMD',social:null})
})

test('a future story does not create a comparison leader',()=>{
  const c=rank(brief([row('CSCO',1)]),news,{},{},Date.parse('2026-12-24T18:00Z')).context.comparison
  assert.equal(c.changed,false)
  assert.deepEqual(c.enriched,[])
  assert.deepEqual(c.without,{news:null,macro:null,social:null})
})

test('preserve technical priority order and distinguish leader changes from top-three turnover',()=>{
  const b=brief([{...row('MSFT',-3,true),priority:'risk'},row('NVDA',5,true),row('AMD',4,true),row('AAPL',3.5,true)])
  const c=rank(b,{}, {},{},now).context.comparison
  assert.deepEqual(c.technical,['MSFT','NVDA','AMD'])
  assert.deepEqual(c.enriched,['NVDA','AMD','AAPL'])
  assert.deepEqual(c.dropped,['MSFT'])
  assert.deepEqual(c.added,['AAPL'])
  assert.equal(c.technicalEligible,4)
  const promoted=rank(brief([row('NVDA',5,true),row('AMD',4,true),row('CSCO',3,true)]),news,{},{},now).context.comparison
  assert.equal(promoted.overlap,3)
  assert.deepEqual(promoted.added,[])
  assert.equal(promoted.changed,true)
})
