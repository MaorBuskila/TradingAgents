import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {SYMBOLS} from '../../lib/alpaca/adapter.mjs'
import {ROLES} from '../../lib/alpaca/agents.mjs'
import {performanceReport,storedPerformance} from '../../lib/v20/service.mjs'

const now=Date.parse('2026-12-24T12:00Z')
const base=[]
for(let ms=Date.parse('2026-12-23');base.length<500;ms-=86400000){
  const date=new Date(ms)
  if([0,6].includes(date.getUTCDay()))continue
  base.unshift({day:date.toISOString().slice(0,10),open:100,close:100,high:105,low:95,volume:200})
}
const ny=new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',hour:'2-digit',hourCycle:'h23'})
const etf=base.map(({day})=>({
  t:new Date(Date.parse(day)+(12-Number(ny.format(Date.parse(day)+43200000)))*3600000).toISOString(),
  o:100,c:100,h:105,l:95,v:200
}))
function setup(t){
  const db=new DatabaseSync(':memory:')
  t.after(()=>db.close())
  db.exec('CREATE TABLE ta_history(symbol TEXT,bars TEXT); CREATE TABLE ta_samples(day TEXT,phase TEXT,payload TEXT); CREATE TABLE ta_morning14(day TEXT,digest TEXT,snapshot TEXT)')
  const insert=db.prepare('INSERT INTO ta_history VALUES(?,?)')
  for(const s of SYMBOLS){
    const rows=s==='NVDA'?base.map((r,i)=>i>=400?{...r,close:104}:r):base
    insert.run(s,JSON.stringify(rows))
  }
  const day=base[400].day
  const snapshot={day,covered:50,selected:'NVDA',top:[{symbol:'NVDA'}],gate:'Wait',trading_approved:false,
    context:{technicalPick:'MSFT',asOf:day+'T21:10Z'},
    analysis:{symbol:'NVDA',rating:'Hold',reports:ROLES.map(id=>({id})),observedAt:day+'T21:10Z',completedAt:day+'T22:00Z'}}
  const save=db.prepare('INSERT INTO ta_morning14 VALUES(?,?,?)')
  save.run(day,'daily17',JSON.stringify(snapshot))
  save.run(day,'pending17-abc','{}')
  db.exec('PRAGMA query_only=ON')
  const DB={
    prepare(sql){
      const statement=db.prepare(sql)
      let params=[]
      return {bind(...p){params=p;return this},all(){return {success:true,results:statement.all(...params)}}}
    },
    batch(stmts){return stmts.map(s=>s.all())}
  }
  return {DB,APCA_API_KEY_ID:'test',APCA_API_SECRET_KEY:'test-only'}
}
test('50 × 500 read-only report compares with both benchmarks and only completed archive decisions',async t=>{
  const env=setup(t)
  let requested
  const data=await performanceReport(env,now,async url=>{
    requested=new URL(url).searchParams.get('symbols')
    return Response.json({bars:{SPY:etf,QQQ:etf}})
  })
  assert.equal(requested,'SPY,QQQ')
  assert.equal(data.benchmarkError,null)
  assert.equal(data.gate,'Wait')
  assert.equal(data.trading_approved,false)
  assert.equal(data.report.signals,1)
  assert.equal(data.report.universe,50)
  assert.equal(data.report.sessions,450)
  assert.equal(data.report.skipped,0)
  assert.ok(!('picks' in data.report))
  assert.equal(Object.keys(data.stocks).length,50)
  assert.equal(data.stocks.NVDA.signals,1)
  assert.equal(data.stocks.MSFT.signals,0)
  assert.equal(data.ledger.entries.length,1)
  assert.equal(data.ledger.excluded,0)
  for(const h of [5,20,60]){
    const m=data.report.horizons[h]
    assert.equal(m.count,1)
    assert.ok(Math.abs(m.spyPct-4*.9995/1.0005)<1e-8)
    assert.equal(m.qqqPct,m.spyPct)
    assert.equal(data.ledger.entries[0].outcomes[h].entryDay,base[401].day)
    assert.equal(data.ledger.summary.find(x=>x.horizon===h).meanSpreadPct,m.spyPct)
  }
})
test('provider failure preserves technical results and missing benchmarks stay null',async t=>{
  const env=setup(t)
  const data=await performanceReport(env,now,async()=>new Response(null,{status:403}))
  assert.equal(data.benchmarkError,'access_denied')
  const stored=await storedPerformance(env.DB,now)
  assert.equal(stored.mode,'technical_only')
  assert.equal(stored.trading_approved,false)
  assert.equal(stored.benchmarks,'not_requested')
  assert.deepEqual(stored.horizons,data.report.horizons)
  for(const h of [5,20,60]){
    assert.equal(stored.portfolio[h].reconciled,true)
    assert.equal(stored.portfolio[h].totalPct,data.report.portfolio[h].totalPct)
    assert.deepEqual(stored.portfolio[h].largest,data.report.portfolio[h].positions)
  }
  assert.equal(stored.horizons[60].spyPct,null)
  assert.equal(stored.horizons[60].qqqPct,null)
  assert.ok(stored.horizons[60].meanPct>0)
})
