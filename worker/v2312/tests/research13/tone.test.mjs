import test from 'node:test'
import assert from 'node:assert/strict'
import {tone} from '../../lib/research13/tone.mjs'
const asOf='2026-12-24T15:00:00.000Z'
function check(rows,symbol='NVDA'){
 const items=rows.map((v,index)=>({family:index%2?'Reuters':'Bloomberg',url:'https://news.example.org/article/'+index,
   publishedAt:'2026-12-24T10:00:00Z',...(typeof v==='string'?{title:v}:v)}))
 return tone({symbol,asOf,items})
}
test('headline events only, equal publisher weights, signs and input references',()=>{
 const v=check(['NVIDIA beats EPS estimates','NVDA lowers guidance','Nvidia boosts its full-year outlook'])
 assert.equal(v.scope,'news_headlines_only')
 assert.deepEqual([v.status,v.score,v.classified,v.positive,v.negative,v.families],['ready',0,3,2,1,2])
 assert.deepEqual(v.evidence.map(r=>[r.ref,r.index,r.sign]),[['N1',0,1],['N2',1,-1],['N3',2,1]])
 assert.deepEqual(v.familyVotes.map(f=>f.vote),[1,-1])
})
test('unequal article counts never give a publisher more weight',()=>{
 const v=check(['Nvidia posts earnings beat','Nvidia guidance was cut','NVIDIA lowers profit forecast',
  {family:'bloomberg',title:'Nvidia cuts forecast for 2027'},{family:'Bloomberg',title:'Nvidia misses estimates'}])
 assert.equal(v.score,-0.75)
 assert.equal(v.positive,1)
 assert.equal(v.negative,4)
})
test('analyst rating and price target require the issuer to be the subject of the call',()=>{
 const v=check(['Broker upgrades NVIDIA to Buy','Nvidia upgraded to Buy by analysts',
   'Analysts cut price target for Nvidia','Firm downgrades Nvidia to Hold',
   'NVDA (NASDAQ:NVDA) price target lifted to $180','Nvidia upgrades server software',
   'Analyst adjusts Nvidia price target','Nvidia upgraded GPUs for faster training'])
 assert.deepEqual(v.evidence.map(e=>e.sign),[1,1,-1,-1,1,null,null,null])
})
test('ambiguous, speculative and negated titles abstain',()=>{
 const v=check(['Nvidia beats estimates and cuts guidance','Nvidia misses expectations but raises outlook',
  'Nvidia reportedly could raise guidance','Did Nvidia beat estimates?','If $NVDA raises guidance',
  'Nvidia never beat expectations','Nvidia beats EPS estimates despite recent losses',
  'Nvidia beats expectations and Amazon shares rise','Nvidia cuts outlook alongside $XYZ',
  'TSLA earnings beat estimates','Nvidia beats forecasts while shares slump','Nvidia does not cut guidance',
  'NVDA raises guidance vs constraints', 'NVDA earnings beat estimates, $GME falls'])
 assert.equal(v.evidence.every(e=>e.sign===null),true)
 assert.equal(v.status,'partial')
 assert.equal(v.score,null)
})
test('neutral statements and non-events are distinct, neither is directional evidence',()=>{
 const v=check(['Nvidia reiterates full-year guidance','Nvidia announces investor day','Nvidia cuts outlook','NVDA beats forecasts'])
 assert.deepEqual([v.neutral,v.abstained,v.classified,v.score],[1,1,2,null])
 assert.deepEqual(v.evidence.map(e=>e.sign),[0,null,-1,1])
 assert.equal(check([]).status,'missing')
})
test('deduplicates both URLs and headlines and excludes stale, future and unattributed items',()=>{
 const v=check([{title:'NVDA beats estimates',publishedAt:'2026-12-22T15:00:00Z'},
  'nvda beats estimates!',{title:'Nvidia lifts revenue forecast',url:'https://news.example.org/article/0?utm_source=copy'},
  {title:'NVIDIA cuts guidance',publishedAt:'2026-12-22T14:59:59Z'},
  {title:'Nvidia beats revenue expectations',publishedAt:'2026-12-24T15:00:01Z'},
  {title:'Nvidia lowers annual profit forecast',family:'unknown'},
  {title:'Nvidia earnings beat expectations',family:'Yahoo Finance'}])
 assert.equal(v.classified,1)
 assert.equal(v.score,null)
 assert.deepEqual(v.evidence.slice(1).map(e=>e.rule),['duplicate','duplicate','outside_window','outside_window','unattributed','unattributed'])
})
test('one syndicated family cannot qualify and score never inferred on invalid input',()=>{
 const v=check([{family:'Kalkine CA',title:'Nvidia boosts guidance'},
  {family:'kalkine media',title:'NVDA raises outlook'},{family:'Kalkine',title:'NVDA cuts forecast'}])
 assert.equal(v.families,1)
 assert.equal(v.score,null)
 assert.equal(tone({}).score,null)
})
test('ambiguous plain tickers do not substitute for an issuer',()=>{
 assert.deepEqual(check(['V cuts guidance','Visa lowers outlook','NYSE:V raises earnings forecast'],'V').evidence.map(e=>e.sign),[null,-1,1])
 assert.deepEqual(check(['MA beats expectations','Mastercard tops estimates','NYSE:MA cuts guidance'],'MA').evidence.map(e=>e.sign),[null,1,-1])
})
