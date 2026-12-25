// Node 24. Pass paths to v23.20 lib/v20 (b57f53d9) and PR #4 decisions.mjs (720527d5).
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
const root=resolve(process.argv[2])
const file=name=>pathToFileURL(resolve(root,name)).href
const {risk,summarize}=await import(file('metrics.mjs'))
const {backtest}=await import(file('backtest.mjs'))
const {decisionSample}=await import(pathToFileURL(resolve(process.argv[3])))
const rows=[10,10,-10].map((netPct,i)=>({kind:'decision',id:'s.t.'+i,netPct,status:'ok'}))
const five=[...rows,...rows.slice(0,2)]
const raw=summarize(five), clean=summarize(decisionSample(five).decisions)
assert.deepEqual(clean,summarize(rows))
assert.equal(raw.count,5)
assert.equal(raw.meanPct,6)
assert.equal(clean.meanPct,10/3)
assert.throws(()=>decisionSample([...five,{...rows[0],netPct:0}]),/Conflicting/)
const bars=[]
for(let i=0;bars.length<135;i++){
 const date=new Date(Date.UTC(2025,0,1+i))
 if([0,6].includes(date.getUTCDay()))continue
 const c=bars.length===55?108:100
 bars.push({day:date.toISOString().slice(0,10),open:c,high:c,low:c,close:c,volume:1000})
}
const prices={AAPL:bars}
const report=backtest(prices)
assert.ok(report.signals>0)
assert.throws(()=>backtest({AAPL:[...bars,bars.at(-1)]}),/invalid_series/)
// Only role and symbol catalogues are mocked for the daily ledger.
const js=readFileSync(resolve(root,'journal.mjs'),'utf8')
 .replace(/^import .*ROLES .*$/m,'const ROLES=["portfolio_manager"]')
 .replace(/^import .*SYMBOLS .*$/m,'const SYMBOLS=["AAPL"]')
 .replace("'./metrics.mjs'",JSON.stringify(file('metrics.mjs')))
const {journal}=await import('data:text/javascript;base64,'+Buffer.from(js).toString('base64'))
const day=bars[55].day,stamp=day+'T22:00:00Z'
const snap={day,gate:'Wait',trading_approved:false,covered:50,selected:'AAPL',top:[{symbol:'AAPL'}],analysis:{symbol:'AAPL',rating:'Buy',reports:[{id:'portfolio_manager'}],observedAt:stamp,completedAt:stamp}}
const result=journal([snap,snap],prices,{now:Date.UTC(2026,0,1)})
assert.equal(result.entries.length,1)
assert.equal(result.excluded,1)
const returns=Array.from({length:120},(_,i)=>100*1.001**(i+1)/(100*1.001**i)-1)
const noisy=risk(returns).sharpe
assert.equal(risk(Array(120).fill(0.001)).sharpe,null)
console.log({signals:report.signals,excluded:result.excluded,raw:raw.meanPct,clean:clean.meanPct,rawWin:raw.winPct,cleanWin:clean.winPct,noisy})
if(process.argv.includes('--fixed'))assert.equal(noisy,null)
else assert.ok(noisy>1e12)
const AAPL = []
for (let i=1; AAPL.length<56; i++) {
  const d=new Date(Date.UTC(2025,0,i))
  if ([0,6].includes(d.getUTCDay())) continue
  const n=AAPL.length
  const open=n<=50 ? 90 : 100*1.001**(n-51)
  const close=n<50 ? 90 : n===50 ? 100 : 100*1.001**(n-50)*1.0005/(n===55 ? .9995 : 1)
  AAPL.push({day:d.toISOString().slice(0,10),symbol:'AAPL',open,close,high:close,low:open,volume:1000})
}
const technical=backtest({AAPL}).portfolio[5].sharpe
console.log({technical})
if(process.argv.includes('--fixed')) assert.equal(technical,null)
else assert.ok(technical>1e12)
assert.ok(Number.isFinite(risk([0,0,0,1e-11]).sharpe))
assert.ok(Math.abs(risk([0.1,-0.2]).maxDrawdownPct+20)<1e-9)
