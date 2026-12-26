// Offline NVDA acceptance, Node 24. Pass Dev checkout as argv[2] and private JSON on stdin.
// base: complete prefix from ta_history, captured: its timestamp, samples: NVDA-only
// ta_samples rows, pages: five pinned Dev results, index: SEC submissions, docs:
// {SEC URL: numbered web text of income statement}. Never commit private inputs.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {mock} from 'node:test'
import {fromStored500} from '../data/stored500.mjs'
import {selectSubmission} from '../data/filing.mjs'
import {attachSec} from '../data/sec-live.mjs'
import {quarter} from '../host/quarter.mjs'

const {base,captured,samples,pages,index,docs}=JSON.parse(readFileSync(0,'utf8'))
const {storedBars}=await import(pathToFileURL(resolve(process.argv[2],'lib/alpaca/bars500.mjs')))
globalThis.fetch=()=>{throw Error('offline replay')}
const target=await fromStored500(pages,Date.parse('2026-12-25T02:30:00Z'))
assert.equal(target.history50.length,500)
assert.ok(base.length>=2)
assert.equal(base[0].day,'2024-12-26')
assert.deepEqual(base.slice(1),target.history50.slice(0,base.length-1))
// Dev returns only the prefix of the original database cell. Reconstruct the
// remaining overlap from the verified window, never substitute a missing price.
const history=[base[0],...target.history50.slice(0,-1)]
const DB={prepare(sql){assert.match(sql,/^SELECT /);return {bind(){return {sql}}}},
 async batch(){return [{success:true,results:[{symbol:'NVDA',bars:JSON.stringify(history)}]},
 {success:true,results:samples}]}}
const early=JSON.parse(samples.find(x=>x.phase==='early').payload)[0]
const late=JSON.parse(samples.find(x=>x.phase==='late').payload)[0]
assert.ok(captured<early.captured&&early.captured<late.captured)
assert.notEqual(early.bars.NVDA.volume,late.bars.NVDA.volume)
mock.timers.enable({apis:['Date'],now:Date.parse(captured)})
async function replay(at){
 mock.timers.setTime(Date.parse(at))
 const results=[]
 for(const offset of [0,100,200,300,400]){
   results.push(await storedBars({DB},{symbol:'NVDA',offset,priceId:results[0]?.priceId}))
 }
 const input=await fromStored500(results)
 assert.equal(input.dataQuality.priceFinal,false)
 assert.equal(input.history50.length,500)
 return {results,input}
}
try{
 const a=await replay(captured)
 assert.deepEqual(a.input.history50,history)
 assert.equal(a.input.history50.at(-1).day,'2026-12-23')
 const b=await replay('2026-12-24T23:30:00Z')
 assert.deepEqual(b.input.history50.at(-1),early.bars.NVDA)
 const c=await replay('2026-12-25T02:30:00Z')
 assert.deepEqual(c.input.history50.at(-1),late.bars.NVDA)
 assert.deepEqual(c.results,pages)
 assert.deepEqual(a.input.history50.slice(1),c.input.history50.slice(0,-1))
 assert.notEqual(a.input.priceId,b.input.priceId)
 assert.notEqual(b.input.priceId,c.input.priceId)
 await assert.rejects(fromStored500(a.results),/stale session/)
 await assert.rejects(fromStored500([b.results[0],...c.results.slice(1)]),/inconsistent page/)
 console.log('PASS 23 -> 24 Dec, 499 retained, correction selected, stale and mixed windows rejected')
}finally{mock.timers.reset()}

async function at(day){
 const selection=selectSubmission(index,day+'T12:00:00Z')
 const r=index.filings.recent
 const visible=Object.fromEntries(Object.entries(r).map(([k,v])=>[k,v.filter((_,i)=>r.filingDate[i]<day)]))
 const report=await quarter(async url=>{
   if(url==='https://data.sec.gov/submissions/CIK0001045810.json')
     return '\nL0: '+JSON.stringify({cik:index.cik,filings:{recent:visible}})
   assert.equal(url,selection.documentUrl)
   return docs[url]
 })
 for(const key of ['date','period','accession'])assert.equal(report[key],selection[key])
 assert.ok(report.date<day)
 return report
}
const before=await at('2026-12-08'),sameDay=await at('2026-12-09'),after=await at('2026-12-10')
assert.equal(before.accession,sameDay.accession)
assert.deepEqual([before.accession,before.period,before.date,before.revenue,before.income],
 ['0001045810-26-000075','2026-07-26','2026-08-26',96221,59688])
assert.deepEqual([after.accession,after.period,after.date,after.revenue,after.income],
 ['0001045810-26-000101','2026-10-25','2026-12-09',115844,65287])
assert.throws(()=>selectSubmission(index,'2026-12-08T12:00:00Z',after),/missing or ambiguous/)
console.log('PASS SEC July -> October quarter, date-only embargo, reported amounts and regression guard')

// Only the replay clock is simulated. The input has no later archive sources.
// The 50 closes here are historical context for the independent filing test.
function context(day,prior){
 const history50=history.filter(b=>b.day<day).slice(-50)
 const date=history50.at(-1).day
 return {symbol:'NVDA',source:'Alpaca SIP',currency:'USD',basis:'raw',timeframe:'1Day',
   history50,bars:history50.slice(-2),limitations:['Historical replay, no trading'],
   sources:{prices:{date,origin:'stored'},...(prior?{sec:{...prior,origin:'archive'}}:{})},
   dataQuality:{mode:'historical',asOf:day+'T12:00:00Z',requests:0,errors:{},refreshed:[],priceFinal:false}}
}
const apply=(day,report,prior)=>attachSec(context(day,prior),
 {proof:{...report,retrievedAt:day+'T11:59:59Z'}})
const july=(await apply('2026-12-08',before)).sources.sec
await assert.rejects(apply('2026-12-09',after,july),/cutoff/)
const updated=await apply('2026-12-10',after,july)
assert.equal(updated.sources.secArchive.accession,before.accession)
assert.equal(updated.sources.sec.accession,after.accession)
assert.deepEqual(updated.sources.sec.usd_millions,{revenue:115844,net_income:65287})
assert.equal(updated.dataQuality.priceFinal,false)
await assert.rejects(apply('2026-12-10',before,updated.sources.sec),/regression/)
console.log('PASS filing replacement in lab adapter, archive retained, premature and stale updates rejected')
