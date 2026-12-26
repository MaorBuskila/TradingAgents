import {readFileSync,readdirSync} from 'node:fs'
import assert from 'node:assert/strict'
import {brief} from './brief.mjs'
import {refresh} from './refresh.mjs'
const [panel,work]=process.argv.slice(2)
const data=JSON.parse(readFileSync(work+'/brief.html','utf8').split('id="model">')[1].split('</script>')[0])
const {holdings}=JSON.parse(readFileSync(work+'/config.json'))
const rows=readdirSync(panel).filter(s=>s.endsWith('.json')).map(s=>JSON.parse(readFileSync(panel+'/'+s)))
const symbols=rows.map(r=>r.symbol)
assert.equal(data.reports.length,5)
for(const change of [x=>x.reports.pop(),x=>x.ranked.pop(),x=>x.reports[0].report.usage.ai_credits++,x=>x.reports[0].day='invalid',x=>x.reports.reverse()]){
  const sample=structuredClone(data)
  change(sample)
  assert.throws(()=>brief(sample,holdings))
}
const html=brief(data,holdings)
assert.equal(html.match(/class="entry"/g).length,5)
const read=async({symbol,offset})=>{
  const r=rows.find(row=>row.symbol===symbol)
  return {...r,offset,total:500,bars:offset<200?Array(100).fill({...r.bars[0],day:'2000-01-01'}):r.bars.slice(offset-200,offset-100)}
}
assert.deepEqual((await refresh(symbols,read)).rows,rows)
await assert.rejects(refresh(symbols,async q=>({...await read(q),...(q.offset===400?{priceId:'invalid'}:{})})))
await assert.rejects(refresh(symbols,read,{cutoff:'2001-01-01'}))
console.log('Brief and injected connector checks passed')
const {verify}=await import('./verify.mjs')
const opt={portfolioAsOf:data.day}
assert.equal(Object.keys((await verify(rows,read,opt)).ids).length,50)
await assert.rejects(verify(rows,read,{portfolioAsOf:'2999-01-01'}))
await assert.rejects(verify(rows,async q=>({...await read(q),priceId:'changed'}),opt))
