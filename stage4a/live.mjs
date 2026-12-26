// Private Dev adapter. The caller owns the daily ledger and supplies the
// issuer registry and sourced facts. Decisions are provided by the active
// ChatGPT host. No external model, execution or data-provider calls.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {validate} from './reports.mjs'

let loaded
async function host(path){
  assert(path,'Set LAB245_BASE to the trusted LAB-245 Stage 2 Worker')
  const src=readFileSync(path,'utf8')
  assert.equal(createHash('sha256').update(src).digest('hex'),
    'bb64afb08b26b4c23e6f96b155cbe9197df37052f72c7d9fc8d0908577d92453','unrecognized Worker')
  const start=src.indexOf('return lab(pDe,{advance:U0,specialists:Qs},')
  const end=src.indexOf('})();export default stageTwoPrivate;',start)
  const runner=src.indexOf('async function runHost(snapshot,question,')
  const gate=src.indexOf('  validate(input)',runner)
  assert(runner>0 && gate>runner && start>gate && end>start)
  // Keep the pinned runHost and createEngine implementation. Replace only
  // the Stage 2 stockanalysis.com input contract with the Dev gate below.
  const moduleText=src.slice(0,runner)+'return function build(devGate){'+src.slice(runner,gate)
    +'  devGate(input)'+src.slice(gate+'  validate(input)'.length,start)
    +'return {runHost,bridge:{advance:U0,specialists:Qs}} }'+src.slice(end)
  const build=(await import('data:text/javascript;base64,'+Buffer.from(moduleText).toString('base64'))).default
  return build(devGate)
}

const validDate=d=>typeof d==='string' && /^\d{4}-\d\d-\d\d$/.test(d) &&
  Number.isFinite(Date.parse(d)) && new Date(d).toISOString().slice(0,10)===d

function devGate({symbol,source,basis,currency,timeframe,priceId,bars,day,filing:f,limitations}){
  assert(/^[A-Z]{1,6}$/.test(symbol) && source==='Alpaca SIP' && basis==='raw' &&
    currency==='USD' && timeframe==='1Day' && typeof priceId==='string' && priceId.trim(),'Dev source')
  assert(bars.length===50 && bars.at(-1).day===day && day<=new Date().toISOString().slice(0,10),'window')
  assert(bars.every((b,i)=>validDate(b.day) && (!i || bars[i-1].day<b.day) &&
    ![0,6].includes(new Date(b.day).getUTCDay()) && (!b.symbol || b.symbol===symbol) &&
    [b.open,b.high,b.low,b.close].every(x=>Number.isFinite(x) && x>0 && x>=b.low && x<=b.high) &&
    Number.isSafeInteger(b.volume) && b.volume>=0),'OHLCV')
  assert(Number.isSafeInteger(f.cik) && f.cik>0,'CIK')
  const prefix='https://www.sec.gov/Archives/edgar/data/'+f.cik+'/'
  assert(f.url.startsWith(prefix) && /^\d{18}\/[\w.-]+\.html?$/.test(f.url.slice(prefix.length)),'SEC URL')
  assert(validDate(f.period) && validDate(f.filed) && f.period<f.filed && f.filed<=day,'filing dates')
  assert(f.metric?.trim() && f.unit==='USD millions' &&
    [f.value,f.priorYearValue].every(v=>Number.isFinite(v) && v>0),'comparative values')
  assert(Array.isArray(limitations) && limitations.every(x=>typeof x==='string' && x.trim()),'limitations')
}

export async function live({row,fact,question,decisions=[],state,limitations=[],choose,save}){
  assert(Array.isArray(decisions) && !(choose && decisions.length),'decision channel')
  const {symbol,source,basis,currency,timeframe,priceId}=row
  const bars=row.bars.slice(-50), day=bars.at(-1)?.day
  const filing={metric:'Quarterly revenue',unit:'USD millions',...fact}
  const snapshot={symbol,source,basis,currency,timeframe,priceId,bars,day,filing,
    limitations:['Raw Dev prices. Corporate actions and closing prices are unverified.',...limitations]}
  const {runHost,bridge}=await (loaded??=host(process.env.LAB245_BASE))
  let index=0
  const result=await runHost(snapshot,question,{bridge,state,save,choose:async context=>{
    const choice=choose?await choose(context):decisions[index]
    if(choice==null)return null
    index++
    return {revision:context.revision,...choice}
  }})
  if(!choose)assert.equal(index,decisions.length,'unused decisions')
  if(result.report){
    validate(result.report,symbol,day,bars,{[symbol]:fact.cik})
    for(const [i,{name}] of result.report.trace.entries()){
      if(name==='filing'||name==='yoy'){
        const e=result.report.evidence[i]
        const expected=name==='filing'?fact.value:100*(fact.value/fact.priorYearValue-1)
        assert(e.source===fact.url && e.day===fact.filed && e.period===fact.period &&
          Math.abs(e.value-expected)<1e-7,'SEC arithmetic')
      }
    }
  }
  return result
}

if(import.meta.main){
  try{
    const input=JSON.parse(readFileSync(0,'utf8'))
    console.log(JSON.stringify(Array.isArray(input)?await Promise.all(input.map(live)):await live(input)))
  }catch(error){console.error(error.message);process.exitCode=1}
}
