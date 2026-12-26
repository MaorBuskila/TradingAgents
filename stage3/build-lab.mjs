import {readFileSync,writeFileSync} from 'node:fs'
import {page} from './ui.mjs'
import {scan} from './scan.mjs'
import {readPanel} from './dev.mjs'
import assert from 'node:assert/strict'
const [base,dir,factsFile,coverageFile,out,run]=process.argv.slice(2)
const read=p=>readFileSync(p,'utf8')
const load=p=>JSON.parse(read(p))
const rows=readPanel(dir),ranked=scan(rows),facts=load(factsFile)
const coverage=load(coverageFile)
assert.deepEqual(coverage.map(x=>x.symbol).sort(),rows.map(r=>r.symbol).sort())
for(const c of coverage)assert(c.secUrl.startsWith("https://www.sec.gov/Archives/")&&new URL(c.newsUrl).protocol==="https:"&&c.period<ranked[0].day)
assert(/^[a-z0-9-]{6,40}$/.test(run))
const ciks={MA:1141391,CSCO:858877,CRM:1108524,V:1403161,NFLX:1065280}
const domains={MA:'investor.mastercard.com',CSCO:'investor.cisco.com',CRM:'investor.salesforce.com',V:'investor.visa.com',NFLX:'ir.netflix.net'}
const inputs=ranked.slice(0,5).map(({symbol,day})=>{
 const r=rows.find(x=>x.symbol===symbol),f=facts.find(x=>x.symbol===symbol)
 assert(f&&f.secUrl.startsWith('https://www.sec.gov/Archives/edgar/data/'+ciks[symbol]+'/'))
 assert.equal(new URL(f.newsUrl).origin,'https://'+domains[symbol])
 assert.equal(f.unit,'USD millions')
 assert(r.basis==='raw'&&r.source==='Alpaca SIP'&&r.timeframe==='1Day'&&r.currency==='USD')
 return {symbol,source:r.source,day,basis:r.basis,currency:r.currency,bars:r.bars.slice(-50),priceId:r.priceId,
  question:'מה מחזק ומה מחליש את האיתות הטכני ביחס להכנסות ולאירועי החברה?',
  filing:{period:f.period,url:f.secUrl,unit:'USD millions',metric:'Quarterly revenue',value:f.revenue,priorYearValue:f.prior},
  newsUrl:f.newsUrl,limitations:['Raw historical prices. Issuer news and SEC facts supplied by research host.']}
})
const module=p=>read(new URL(p,import.meta.url)).replace(/^import .*$/gm,'').replace(/^export /gm,'')
const runner=module('../stage2/host/runner.mjs')
const tools=module('../stage2/host/tools.mjs')
const gate=`
function validate({symbol,day,bars,basis,source,currency,filing:f,newsUrl,priceId}){
 check(source==='Alpaca SIP'&&basis==='raw'&&currency==='USD'&&text(priceId),'bad series')
 check(validDay(day)&&bars.length===50&&bars.at(-1).day===day&&bars.every((b,i)=>validDay(b.day)&&(!i||bars[i-1].day<b.day)&&b.close>0&&b.volume>0),'bad history')
 check(validDay(f.period)&&f.period<day&&[f.value,f.priorYearValue].every(x=>Number.isFinite(x)&&x>0)&&text(newsUrl),'bad facts')
}
`
const source=read(base),anchor='export default stageTwoPrivate;'
assert(source.split(anchor).length===2&&source.includes('async function U0(')&&source.includes('var Qs=zm.agents'))
const html=page().replaceAll("'/api'","'/stage3/api'").replaceAll("'/ask'","'/stage3/ask'")
const bundle=[tools,runner.slice(runner.indexOf('const clone'),runner.indexOf('function validate')),gate,
 runner.slice(runner.indexOf('async function runHost')),module('./lab.mjs'),
 'return service(stageTwoPrivate,{advance:U0,specialists:Qs},'+JSON.stringify({ranked,inputs,coverage,run})+','+JSON.stringify(html)+')'].join('\n')
writeFileSync(out,source.replace(anchor,()=> 'export default (()=>{'+bundle+'})();'))
