import {SYMBOLS} from '../alpaca/adapter.mjs'
import {fetchBenchmarks} from '../alpaca/history.mjs'
import {snapshot,eligible} from '../alpaca/snapshot.mjs'
import {backtest} from './backtest.mjs'
import {journal} from './journal.mjs'
import {summarize} from './metrics.mjs'

const periods=[5,20,60]
const feeBps=5
async function prices(db,now){
  const {bySymbol}=await snapshot(db,now,undefined,true)
  if(!SYMBOLS.every(s=>bySymbol[s]?.length>=500))throw Error('incomplete_history')
  // Preserve missing collection dates as explicit holes, never extend a holding period.
  const dates=eligible(now).slice(2)
  for(const s of SYMBOLS){
    const bars=bySymbol[s], extra=new Map(bars.slice(500).map(b=>[b.day,b]))
    bySymbol[s]=bars.slice(0,500).concat(dates.map(day=>extra.get(day)??{day}))
  }
  return bySymbol
}
function compact(data){
  const {picks,...report}=data
  return report
}
export async function storedPerformance(db,now=Date.now()){
  const report=compact(backtest(await prices(db,now),{feeBps}))
  for(const p of Object.values(report.portfolio)){
    if(!p.positions)continue
    const chain=p.positions.reduce((v,x)=>v*(x.close/x.entry)*(x.closed?1-feeBps/10000:1)/(1+feeBps/10000),1)
    p.reconciled=Math.abs(100*(chain-1)-p.totalPct)<1e-7
    p.largest=[...p.positions].sort((a,b)=>Math.abs(b.netPct)-Math.abs(a.netPct)).slice(0,3)
    delete p.positions
  }
  return {...report,basis:'raw',benchmarks:'not_requested',mode:'technical_only',trading_approved:false}
}
async function archive(db){
  const result=await db.prepare("SELECT json_remove(snapshot,'$.rows','$.checks','$.provenance.evidence','$.analysis.links') AS data FROM ta_morning14 WHERE digest='daily17' ORDER BY day DESC LIMIT 252").all()
  if(result.success===false)throw Error('archive_unavailable')
  return result.results.map(x=>JSON.parse(x.data))
}
export async function performanceReport(env,now=Date.now(),fetchImpl=fetch){
  const [bySymbol,records]=await Promise.all([prices(env.DB,now),archive(env.DB)])
  const first=SYMBOLS.map(s=>bySymbol[s][0].day).sort()[0]
  const end=bySymbol[SYMBOLS[0]].at(-1).day
  const {series,error}=await fetchBenchmarks(env,first,end,{nowMs:now,fetchImpl})
  const options={feeBps,benchmarks:series,now}
  const result=backtest(bySymbol,options)
  const stocks=Object.fromEntries(SYMBOLS.map(s=>{
    const picks=result.picks.filter(p=>p.symbol===s)
    const horizons=Object.fromEntries(periods.map(h=>[h,summarize(picks.map(p=>p.outcomes[h]))]))
    return [s,{signals:picks.length,horizons}]
  }))
  const ledger=journal(records,bySymbol,options)
  return {report:compact(result),stocks,ledger,benchmarkError:error,
    trading_approved:false,gate:'Wait'}
}
