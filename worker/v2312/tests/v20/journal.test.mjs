import test from 'node:test'
import assert from 'node:assert/strict'
import {ROLES} from '../../lib/alpaca/agents.mjs'
import {journal} from '../../lib/v20/journal.mjs'

const days=['2026-11-02','2026-11-03','2026-11-04','2026-11-05','2026-11-06','2026-11-09','2026-11-10']
const bars=delta=>days.map((day,i)=>({day,open:100,low:99,high:101+delta*i,close:100+delta*i,volume:1000}))
const series={NVDA:bars(1),AMD:bars(0)}
const options={now:Date.parse('2026-11-12T00:00:00Z'),benchmarks:{SPY:bars(0),QQQ:bars(0)},feeBps:0}
function fixture(){
  const reports=ROLES.map(id=>({id,body:'Buy',stance:id==='trader'?'Sell':null}))
  const audit=ROLES.map(id=>({id,reasons:id==='social'?['no_supported_citation']:[],forwarded:id==='social'?[]:['E1']}))
  return {day:days[0],covered:50,gate:'Wait',trading_approved:false,selected:'NVDA',top:[{symbol:'NVDA'}],
    provenance:{audit},context:{asOf:'2026-11-02T23:00:00Z',comparison:{technical:['AMD']}},
    analysis:{symbol:'NVDA',observedAt:'2026-11-02T23:05:00Z',completedAt:'2026-11-03T01:00:00Z',rating:'Hold',reports}}
}
test('pair only same-session outcomes, keep Wait separate and avoid inferring calls',()=>{
  const b=fixture(), copy=structuredClone(b)
  const {entries,summary}=journal([b],series,options)
  const [e]=entries
  assert.equal(e.rating,'Hold')
  assert.equal(e.gate,'Wait')
  assert.equal(e.roles.length,12)
  assert.equal(e.roles.find(r=>r.id==='bull').stance,null)
  assert.equal(e.roles.find(r=>r.id==='social').supported,false)
  assert.equal(e.roles.find(r=>r.id==='trader').stance,'Sell')
  assert.equal(e.roles.at(-1).stance,'Hold')
  assert.equal(summary[0].pairedCount,1)
  assert.ok(Math.abs(summary[0].meanSpreadPct-5)<1e-6)
  assert.equal(summary[1].meanSpreadPct,null)
  assert.deepEqual(b,copy)
})
test('a report completed after next open cannot enter retroactively',()=>{
  const b=fixture()
  b.analysis.completedAt='2026-11-03T16:00:00Z'
  const e=journal([b],series,options).entries[0]
  assert.equal(e.outcomes[5].entryDay,days[2])
})
test('no baseline is distinct from a zero spread and quiet days are counted separately',()=>{
  const b=fixture()
  b.context.comparison.technical=[]
  const quiet={...b,day:days[1],selected:null,analysis:null,top:[]}
  const result=journal([b,quiet,b],series,options)
  assert.equal(result.quiet,1)
  assert.equal(result.excluded,1)
  assert.equal(result.summary[0].meanSpreadPct,null)
  assert.equal(result.entries[0].technicalOutcomes,null)
})
test('incomplete or temporally inconsistent snapshots cannot enter the ledger',()=>{
  const b=fixture()
  const result=journal([{...b,gate:'Buy'},{...b,analysis:{...b.analysis,completedAt:null}},
    {...b,analysis:{...b.analysis,completedAt:'2027-11-03T00:00:00Z'}},
    {...b,analysis:{...b.analysis,reports:[]}},null],series,options)
  assert.equal(result.entries.length,0)
  assert.equal(result.excluded,5)
})
test('role summaries include explicit calls only, without flipping Sell into a short position',()=>{
  const {roleStats}=journal([fixture()],series,options)
  assert.equal(roleStats.length,12)
  assert.equal(roleStats.find(r=>r.id==='social').supported,0)
  assert.deepEqual(roleStats.find(r=>r.id==='bear').stances,[])
  const trader=roleStats.find(r=>r.id==='trader')
  assert.equal(trader.reports,1)
  assert.equal(trader.supported,1)
  assert.equal(trader.stances[0].stance,'Sell')
  assert.equal(trader.stances[0].count,1)
  assert.ok(Math.abs(trader.stances[0].meanPct-5)<1e-6)
  assert.deepEqual(trader.stances[1],{stance:'Sell',horizon:20,count:0,meanPct:null})
})
test('40% jumps invalidate only affected horizons and never enter stance statistics',()=>{
  const stock=bars(0)
  stock[5]={...stock[5],close:140,high:140}
  const result=journal([fixture()],{...series,NVDA:stock},options)
  assert.equal(result.entries[0].outcomes[5].reason,'close_jump')
  assert.equal(result.summary[0].pairedCount,0)
  assert.equal(result.roleStats.at(-1).stances[0].meanPct,null)
  stock[5]=bars(0)[5]
  stock[6]={...stock[6],close:60,low:60}
  const {outcomes}=journal([fixture()],{...series,NVDA:stock},options).entries[0]
  assert.equal(outcomes[5].status,'ok')
  assert.equal(outcomes[20].reason,'close_jump')
})
test('panel catches omitted internal and trailing sessions without a benchmark',()=>{
  for(const missing of [2,6]){
    const stock=series.NVDA.filter((_,i)=>i!==missing)
    const {outcomes}=journal([fixture()],{...series,NVDA:stock},{now:options.now}).entries[0]
    assert.equal(outcomes[20].reason,'missing_stock_session')
    assert.equal(outcomes[5].status,missing===2?'invalid':'ok')
  }
})
