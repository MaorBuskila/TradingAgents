// Independently check a finished private host run, without starting another job.
import {DatabaseSync} from 'node:sqlite'
import {readFileSync,readdirSync} from 'node:fs'
import {join} from 'node:path'
import assert from 'node:assert/strict'
import {rank} from '../stage4a/daily.mjs'
import {validate} from '../stage4a/reports.mjs'

const [dir,work]=process.argv.slice(2)
const json=p=>JSON.parse(readFileSync(p))
const input=name=>json(join(work,name))
const {holdings,jobs}=input('config.json')
const {day,ids,portfolioAsOf,historical}=input('refresh.json')
const {selected,session}=input('plan.json')
assert(session===day&&historical&&portfolioAsOf<=day)
const panel=readdirSync(dir).filter(f=>/^[A-Z]+\.json$/.test(f)).map(f=>json(join(dir,f)))
const ranked=rank(panel)
assert(panel.every(r=>r.priceId===ids[r.symbol]&&r.bars.at(-1).day===day))
assert.equal(new Set(selected).size,5)
for(const held of [true,false]){
  const expected=ranked.filter(r=>holdings.includes(r.symbol)===held).slice(0,2).map(r=>r.symbol)
  assert.deepEqual(selected.slice(held?0:2,held?2:4),expected)
}
const html=readFileSync(join(work,'brief.html'),'utf8')
const model=JSON.parse(html.split('id="model">')[1].split('</script>')[0])
assert.deepEqual(model.ranked,ranked)
assert.deepEqual([...html.matchAll(/class="entry" href="#([A-Z]+)"/g)].map(m=>m[1]),selected)
const issuer=Object.fromEntries(selected.map(s=>[s,jobs[s].fact.cik]))
const db=new DatabaseSync(join(work,'host.sqlite'),{readOnly:true})
const results=db.prepare('SELECT * FROM jobs WHERE session=? ORDER BY slot').all(day)
db.close()
assert.deepEqual(results.map(x=>x.symbol),selected)
let calculations=0,delegations=0,finishes=0
for(const [i,j] of results.entries()){
  const s=j.symbol
  assert.equal(j.state,'done')
  const report=JSON.parse(j.result)
  assert.deepEqual(input(s+'.json').state.report,report)
  assert.deepEqual(validate(report,s,day,panel.find(r=>r.symbol===s).bars,issuer),model.reports[i])
  const f=jobs[s].fact
  assert(f.filed<=day&&f.period<f.filed)
  for(const [k,t] of report.trace.entries()){
    if(t.name==='finish'){finishes++;continue}
    if(t.name==='delegate'){delegations++;continue}
    calculations++
    if(['yoy','filing'].includes(t.name)){
      const e=report.evidence[k]
      assert(e.source===f.url&&e.period===f.period&&e.day===f.filed)
      assert(Math.abs(e.value-(t.name==='filing'?f.value:100*(f.value/f.priorYearValue-1)))<1e-7)
    }
  }
}
assert.equal(finishes,5)
console.log({day,coverage:ranked.length,calculations,delegations,finishes,credits:0})
