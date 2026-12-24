import test from 'node:test'
import assert from 'node:assert/strict'
import {project,sessions,current} from '../../lib/morning14/brief.mjs'
import {saveReviewed,brief} from '../../lib/morning14/review.mjs'
const clock=s=>Date.parse(s+'Z')
const base=clock('2026-12-24T17:26')
const early=clock('2026-12-24T19:00')
const day='2026-12-24',phase='early'
const prices=d=>({day:d,open:101,high:104,low:99,close:100,volume:100})
const dates=[]
for(let t=Date.parse('2026-12-23');dates.length<500;t-=86400000){
 const d=new Date(t)
 if(![0,6].includes(d.getUTCDay()))dates.unshift(prices(d.toISOString().slice(0,10)))
}
const history=[{symbol:'NVDA',bars:JSON.stringify(dates)}]
const trial=(time,close,extra={})=>({started:day+'T'+time+':00Z',captured:day+'T'+time+':03Z',
 requests:1,error:'missing_symbols',bars:{NVDA:{...prices(day),close}},...extra})
const samples=tries=>[{day,phase,payload:JSON.stringify(tries)}]
test('earliest collection window, holiday, weekend, regular close and DST',()=>{
 assert.deepEqual(sessions(base),{day:'2026-12-23',previous:'2026-12-22'})
 assert.equal(sessions(clock('2026-12-24T18:29')).day,'2026-12-23')
 assert.equal(sessions(clock('2026-12-24T18:30')).day,day)
 assert.equal(sessions(clock('2026-12-27T22:00')).day,day)
 assert.deepEqual(sessions(clock('2026-12-28T21:30')),{day:'2026-12-28',previous:day})
 assert.equal(sessions(clock('2027-03-15T20:29')).day,'2027-03-12')
 assert.equal(sessions(clock('2027-03-15T20:30')).day,'2027-03-15')
 assert.throws(()=>sessions(clock('2028-02-05T22:00')))
})
test('latest valid correction wins, ignoring early, future or failed attempts',()=>{
 const tries=[trial('18:40',102),trial('18:35',100),trial('18:25',103),
   trial('19:10',101),trial('18:50',104,{error:'access_denied'})]
 const bar=project(history,samples(tries),early).NVDA
 assert.equal(bar.length,500);assert.equal(bar.at(-1).close,102)
 assert.equal(project(history,samples(tries),base).NVDA.at(-1).day,'2026-12-23')
})
function readonly(attempts){
 return {
   prepare(q){assert.ok(q.startsWith('SELECT '));return {bind(){return this},first(){return null}}},
   batch(stmts){assert.equal(stmts.length,2);return [history,attempts].map(results=>({success:true,results}))}
 }
}
test('partial day is distinct from stale or missing data, no writes or inherited agent run',async()=>{
 const partial=await brief(readonly(samples([trial('18:40',104)])),null,early)
 assert.equal(partial.covered,1);assert.equal(partial.missing.length,49)
 assert.equal(partial.selected,'NVDA');assert.equal(partial.analysis,null)
 assert.equal(partial.trading_approved,false);assert.equal(partial.gate,'Wait')
 assert.equal((await current(readonly([]),early)).covered,0)
 assert.equal((await current(readonly(samples([trial('18:40',107)])),early)).covered,0)
 assert.equal((await current(readonly(samples([trial('18:40',104)])),clock('2026-12-28T22:00'))).covered,0)
})
test('unknown archive and changed report fail closed',async()=>{
 assert.equal(await brief(readonly([]),'2026-12-29'),null)
 await assert.rejects(()=>saveReviewed(readonly([]),new TextEncoder().encode('{}')),/unreviewed_input/)
})
