import test from 'node:test'
import assert from 'node:assert/strict'
import {groups,latestUrl,resolveReview,reviewUrl} from '../app/reviewSelection.ts'

const symbol='NVDA', day='2024-12-23'
const reports=groups.flatMap(g=>g.ids).map(id=>({id,label:id,body:'example'}))
const analysis={symbol,observedAt:'2024-12-23T21:00:00Z',reports,links:[]}
const archive={archived:true,selected:symbol,day,analysis,gate:'Wait',trading_approved:false}
const latest={symbol,review:{symbol,day:'2024-12-24',analysis:{...analysis,observedAt:'2024-12-24T21:00:00Z'},gate:'Wait',trading_approved:false}}

test('archive and latest use mutually exclusive query parameters',()=>{
  assert.equal(reviewUrl(symbol,day),'/api/morning14?day='+day)
  assert.equal(reviewUrl(symbol,null),'/api/morning14?symbol=NVDA')
  assert.throws(()=>reviewUrl(symbol,''))
  assert.throws(()=>reviewUrl(symbol,'2024-12-23&symbol=AAPL'))
  assert.equal(latestUrl(symbol),'/?symbol=NVDA#ta-chart')
})
test('same stock on two days stays bound to the chosen date',()=>{
  assert.equal(resolveReview(archive,symbol,day).day,day)
  assert.equal(resolveReview(latest,symbol,null).day,'2024-12-24')
  assert.throws(()=>resolveReview(latest,symbol,day))
  assert.throws(()=>resolveReview(archive,symbol,'2024-12-24'))
})
test('no analysis or a different selected stock means no matching report',()=>{
  assert.equal(resolveReview({...archive,analysis:null},symbol,day),null)
  assert.equal(resolveReview(archive,'AAPL',day),null)
  assert.equal(resolveReview({symbol,review:null},symbol,null),null)
})
test('mismatched, incomplete or unsafe results cannot become a ready review',()=>{
  for(const change of [{archived:false},{gate:'Buy'},{trading_approved:true},
    {analysis:{...analysis,symbol:'AAPL'}},{analysis:{...analysis,reports:reports.slice(1)}},
    {analysis:{...analysis,reports:[...reports].reverse()}},{analysis:{...analysis,observedAt:'2999-01-01'}}]){
    assert.throws(()=>resolveReview({...archive,...change},symbol,day))
  }
  assert.throws(()=>resolveReview(latest,'AAPL',null))
})
