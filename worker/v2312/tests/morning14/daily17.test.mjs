import {rank} from '../../lib/v18/ranking.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {advance} from '../../lib/morning14/daily17.mjs'
import {stockReview,brief} from '../../lib/morning14/review.mjs'
import {agentBundle,ROLES} from '../../lib/alpaca/agents.mjs'
import {connect} from '../../lib/research13/bridge.mjs'

function fixture(t){
 const sql=new DatabaseSync(':memory:')
 t.after(()=>sql.close())
 sql.exec('CREATE TABLE ta_morning14(day TEXT PRIMARY KEY,digest TEXT NOT NULL,snapshot TEXT NOT NULL)')
 const DB={prepare(q){return {bind:(...args)=>({first:()=>sql.prepare(q).get(...args),run:()=>sql.prepare(q).run(...args)})}}}
 const bars=[]
 for(let d=Date.parse('2026-12-24');bars.length<500;d-=86400000){
   const dt=new Date(d)
   if(![0,6].includes(dt.getUTCDay()))bars.unshift({day:dt.toISOString().slice(0,10),open:100,close:100,low:99,high:101,volume:1000})
 }
 const base=agentBundle('NVDA',bars)
 base.price={priceId:'a'.repeat(64),source:'Alpaca SIP',basis:'raw'}
 const now=Date.parse('2026-12-25T02:00Z'),symbol='NVDA',asOf=new Date(now).toISOString()
 const packet=connect(base,{symbol,evidenceAsOf:asOf,asOf,captured:asOf,community:{}},now)
 const top=[{symbol,ma50:100,close:100,trigger:'test'}]
 const b={covered:50,day:base.day,top,rows:top,selected:symbol,gate:'Wait',trading_approved:false}
 const deps={now,scan:async()=>b,sample:async()=>({status:'stored'}),bundle:async()=>packet,inputs:async()=>base}
 return {b,DB,deps,run:(a={})=>advance({DB},a,deps)}
}
test('partial sessions wait and quiet days save without workers or research requests',async t=>{
 const {b,DB,deps,run}=fixture(t)
 deps.sample=()=>assert.fail()
 b.covered=49
 assert.equal((await run()).status,'incomplete')
 b.covered=50;b.selected=null;b.top=[]
 assert.equal((await run()).status,'quiet')
 assert.equal((await run()).reports,0)
 assert.equal((await brief(DB,b.day)).analysis,undefined)
})
test('12 Maor roles, resume, duplicate protection, citations, archive and stock readback',async t=>{
 const {b,DB,run}=fixture(t)
 let step=await run()
 assert.equal((await run()).key,step.key)
 const bad={role:'market',key:step.key,worker:'w1',report:'Test [E13]'}
 assert.equal((await run(bad)).error,'invalid_report')
 for(const role of ROLES){
   assert.equal(step.request.id,role)
   const report=role==='portfolio_manager'?{rating:'Hold',executive_summary:'Test [E1]',investment_thesis:'Test'}:
    role==='trader'?{action:'Hold',reasoning:'Test [E1]'}:
    role==='research_manager'?{recommendation:'Hold',rationale:'Test [E1]',strategic_actions:'Test'}:
    ['news','social','fundamentals'].includes(role)?'Insufficient evidence':'Test [E1]'
   const args={role,key:step.key,worker:'worker-'+role,report}
   step=await run(args)
   if(role==='market'){
     assert.equal((await run(args)).error,'stale_step')
     assert.equal(await stockReview(DB,'NVDA'),null)
     assert.equal((await run({role:'social',key:step.key,worker:args.worker,report:'missing'})).error,'invalid_worker')
   }
 }
 assert.equal(step.status,'complete')
 assert.deepEqual(await run(),step)
 const saved=await brief(DB,b.day)
 assert.equal(saved.analysis.supported,9)
 assert.equal(saved.analysis.rating,'Hold')
 assert.equal((await stockReview(DB,'NVDA',Date.parse('2026-12-26'))).analysis.reports.length,12)
 assert.equal(await stockReview(DB,'AMD'),null)
})
test('changed prices stop a pending graph',async t=>{
 const {deps,run}=fixture(t)
 await run()
 deps.inputs=async()=>({price:{priceId:'changed'}})
 assert.equal((await run()).error,'snapshot_changed')
})

test('v23.19 freezes an event selection across all 12 steps even if the technical scan is quiet',async t=>{
 const {b,DB,deps,run}=fixture(t)
 Object.assign(b.rows[0],{pct:0,material:false,volRatio:1})
 b.selected=null;b.top=[]
 let calls=0
 deps.screen=async()=>{calls++;return rank(b,{bySymbol:{NVDA:[{score:92,publishedAt:'2026-12-24T18:00Z'}]}},{},{},deps.now)}
 deps.supplement=async packet=>({...packet,evidence:[...packet.evidence,{ref:'E14',role:'news',data:{items:[]}}]})
 let step=await run()
 for(const role of ROLES){
   assert.equal(step.request.id,role)
   const report=role==='portfolio_manager'?{rating:'Hold',executive_summary:'Test [E1]',investment_thesis:'Test'}:
    role==='trader'?{action:'Hold',reasoning:'Test [E1]'}:
    role==='research_manager'?{recommendation:'Hold',rationale:'Test [E1]',strategic_actions:'Test'}:
    role==='news'?'Test [E14]':['social','fundamentals'].includes(role)?'Insufficient evidence':'Test [E1]'
   step=await run({role,key:step.key,worker:'worker-'+role,report})
 }
 assert.equal(step.status,'complete')
 assert.equal((await run()).symbol,'NVDA')
 assert.equal(calls,1)
 assert.equal(step.comparison.changed,true)
 assert.deepEqual(step.comparison.technical,[])
 assert.equal(step.comparison.without.news,null)
 assert.deepEqual(step.comparison.enriched,['NVDA'])
 assert.deepEqual((await brief(DB,b.day)).context.comparison,step.comparison)
 assert.equal((await brief(DB,b.day)).analysis.supported,10)
})
