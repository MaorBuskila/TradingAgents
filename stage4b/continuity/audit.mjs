import assert from 'node:assert/strict'
import {readFileSync,readdirSync} from 'node:fs'
import {join} from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {session,windowAt} from './session.mjs'
import {rank} from '../../stage4a/daily.mjs'
import {validate} from '../../stage4a/reports.mjs'

const [panel,dir]=process.argv.slice(2)
const read=p=>JSON.parse(readFileSync(p))
const rows=readdirSync(panel).filter(f=>/^[A-Z]+\.json$/.test(f)).map(f=>read(join(panel,f)))
const db=new DatabaseSync(join(dir,'historical.sqlite'),{readOnly:true})
const days=db.prepare('SELECT session FROM batches ORDER BY session').all().map(x=>x.session)
assert(days.length>=3)
const last=new Map()
const fail=()=>assert.fail('unexpected new research')
let previous,turns=0,delegations=0,rotations=0
for(const day of days){
  const source=read(join(dir,day+'.json'))
  const daily=windowAt(rows,day)
  const ranked=rank(daily)
  if(previous)for(const row of daily)assert.deepEqual(row.bars.slice(0,-1),previous.find(x=>x.symbol===row.symbol).bars.slice(1))
  previous=daily
  const held=new Set(source.account.holdings)
  const pair=flag=>ranked.filter(r=>held.has(r.symbol)===flag).slice(0,2).map(r=>r.symbol)
  const top=[...pair(true),...pair(false)]
  const pool=ranked.map(r=>r.symbol).filter(s=>!top.includes(s))
  const rotation=pool.reduce((a,b)=>(last.get(b)||'')<(last.get(a)||'')?b:a)
  if(rotation!==pool[0])rotations++
  const jobs=db.prepare('SELECT * FROM jobs WHERE session=? ORDER BY slot').all(day)
  assert.deepEqual(jobs.map(j=>j.symbol),[...top,rotation])
  const page=join(dir,day,'brief.html')
  const html=readFileSync(page,'utf8')
  const model=JSON.parse(html.split('id="model">')[1].split('</script>')[0])
  assert.deepEqual(model.ranked,ranked)
  assert.deepEqual([...html.matchAll(/class="entry" href="#([A-Z]+)"/g)].map(m=>m[1]),[...top,rotation])
  for(const [i,j] of jobs.entries()){
    const {symbol}=j,f=source.filings[symbol].fact
    assert.equal(j.state,'done')
    last.set(symbol,day)
    const r=JSON.parse(j.result)
    assert.deepEqual(read(join(dir,day,symbol+'.json')).report,r)
    assert.deepEqual(validate(r,symbol,day,daily.find(x=>x.symbol===symbol).bars,{[symbol]:f.cik}),model.reports[i])
    turns+=r.trace.length
    delegations+=r.trace.filter(t=>t.name==='delegate').length
    for(const [k,t] of r.trace.entries()){
      if(!['filing','yoy'].includes(t.name))continue
      const e=r.evidence[k]
      assert(e.source===f.url&&e.day===f.filed&&e.period===f.period&&e.day<day)
      assert(Math.abs(e.value-(t.name==='filing'?f.value:100*(f.value/f.priorYearValue-1)))<1e-7)
    }
  }
  const again=await session({dir,rows,source,choose:fail})
  assert(again.count===5&&again.dispatched===0&&again.resumed===0)
  assert.equal(readFileSync(page,'utf8'),html)
  for(const mutate of [s=>s.account.effectiveAt='2999-01-01T00:00:00Z',
      s=>s.filings[top[0]].fact.filed=day,s=>s.filings[top[1]].fact.value++,
      s=>s.account.holdings=[]]){
    const bad=structuredClone(source)
    mutate(bad)
    await assert.rejects(session({dir,rows,source:bad,choose:fail}),/future snapshot|filing cutoff|changed source/)
  }
}
assert.equal(db.prepare('SELECT count(*) n FROM jobs').get().n,days.length*5)
assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok')
db.close()
console.log({days,turns,delegations,rotations,issuers:last.size,blocked:4*days.length})
