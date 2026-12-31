// Compare retrieved private reports with independent arithmetic on the source panel.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {readPanel} from './dev.mjs'
import {scan} from './scan.mjs'
import {cited} from '../stage2/host/tools.mjs'
const [dir,privateDir]=process.argv.slice(2)
const read=p=>JSON.parse(readFileSync(privateDir+'/'+p+'.json'))
const panel=readPanel(dir)
const mean=x=>x.reduce((a,b)=>a+b,0)/x.length
let count=0,delegations=0
for(const {symbol,day} of scan(panel).slice(0,5)){
 const r=read('report-'+symbol)
 const f=read('facts').find(x=>x.symbol===symbol)
 assert(r.symbol===symbol&&r.day===day&&r.engine==='createEngine'&&r.trading_approved===false)
 assert(r.usage.ai_credits===0&&r.usage.data_credits===0&&r.trace.at(-1).name==='finish')
 cited(r.summary,r.evidence)
 const c=panel.find(x=>x.symbol===symbol).bars.slice(-50).map(b=>b.close)
 const changes=c.slice(1).map((v,i)=>100*(v/c[i]-1))
 const avg=mean(changes)
 const expected={close:c.at(-1),return:100*(c.at(-1)/c[0]-1),ma20:mean(c.slice(-20)),
  risk:Math.sqrt(changes.reduce((a,x)=>a+(x-avg)**2,0)/(changes.length-1)),
  filing:f.revenue,yoy:100*(f.revenue/f.prior-1)}
 assert.equal(r.trace.length,r.evidence.length+1)
 for(const [i,e] of r.evidence.entries()){
  const {name,agent}=r.trace[i]
  assert.equal(e.id,'e'+(i+1))
  if(name==='delegate'){
   assert.equal(e.source,'host: '+agent)
   cited(e.value,r.evidence.slice(0,i))
   assert(e.value.includes(f.insight)&&e.value.includes(f.risk))
   delegations++
  }else{
   assert.equal(e.source,['filing','yoy'].includes(name)?f.secUrl:'Alpaca SIP')
   assert(Number.isFinite(e.value)&&Math.abs(e.value-expected[name])<1e-7)
   count++
  }
 }
}
console.log({count,delegations})
