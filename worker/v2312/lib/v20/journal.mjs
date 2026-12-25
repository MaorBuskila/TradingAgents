import { ROLES } from '../alpaca/agents.mjs'
import { SYMBOLS } from '../alpaca/adapter.mjs'
import { evaluate } from './metrics.mjs'

const periods = [5,20,60]
const ratings = ['Buy','Overweight','Hold','Underweight','Sell']
const validDay = d => typeof d==='string' && /^\d{4}-\d\d-\d\d$/.test(d) &&
  Number.isFinite(Date.parse(d)) && new Date(d).toISOString().slice(0,10)===d

// Legacy prose is not a forecast. Keep only archived structured fields.
function stance(id,report,rating){
  if(id==='portfolio_manager')return rating
  if(id==='trader'&&['Buy','Hold','Sell'].includes(report.stance))return report.stance
  if(id==='research_manager'&&ratings.includes(report.stance))return report.stance
  return null
}

function evidence(b){
  const audit=b.provenance?.audit
  return ROLES.map((id,i)=>{
    const item=Array.isArray(audit)?audit.find(x=>x?.id===id):null
    const refs=Array.isArray(item?.forwarded)?item.forwarded.filter(x=>/^E\d+$/.test(x)):[]
    const supported=item?item.reasons?.length===0&&refs.length>0:null
    return {id,stance:stance(id,b.analysis.reports[i],b.analysis.rating),supported,refs}
  })
}

function valid(b,now){
  const a=b.analysis, t=Date.parse(a?.completedAt)
  return b.covered===50 && SYMBOLS.includes(b.selected) && a?.symbol===b.selected &&
    b.top?.[0]?.symbol===b.selected && ratings.includes(a.rating) &&
    Array.isArray(a.reports) && a.reports.length===ROLES.length &&
    ROLES.every((id,i)=>a.reports[i]?.id===id) &&
    typeof a.completedAt==='string' && a.completedAt.endsWith('Z') &&
    t>=Date.parse(b.day) && t<=now && Date.parse(a.observedAt)<=t &&
    (!b.context||Date.parse(b.context.asOf)<=t)
}

function roleStatsFor(entries){
  return ROLES.map((id,i)=>{
    const supported=entries.filter(e=>e.roles[i].supported===true).length
    const stances=[]
    for(const stance of ratings){
      const calls=entries.filter(e=>e.roles[i].stance===stance)
      if(!calls.length)continue
      for(const horizon of periods){
        const measured=calls.map(e=>e.outcomes[horizon]).filter(x=>x.status==='ok'&&Number.isFinite(x.netPct))
        const count=measured.length
        const meanPct=count?measured.reduce((sum,x)=>sum+x.netPct,0)/count:null
        stances.push({stance,horizon,count,meanPct})
      }
    }
    return {id,reports:entries.length,supported,stances}
  })
}

// Outcomes are hypothetical long observations of the research selection,
// including Hold and Sell. Neither the gate nor the rating initiates a trade.
export function journal(snapshots,bySymbol,options={}){
  const entries=[], seen=new Set()
  let excluded=0,quiet=0
  const now=options.now??Date.now()
  // A hole in one issuer cannot silently extend the holding period. Infer
  // observed US sessions from the whole panel, even without a benchmark.
  const observed=new Set()
  for(const series of [...Object.values(bySymbol),...Object.values(options.benchmarks??{})]){
    if(Array.isArray(series))for(const row of series)if(row?.day)observed.add(row.day)
  }
  const calendar=[...observed].filter(validDay).sort()
  const offsets=new Map(calendar.map((d,i)=>[d,i]))
  for(const b of snapshots){
    if(!validDay(b?.day)||b.gate!=='Wait'||b.trading_approved!==false||seen.has(b.day)){
      excluded++;continue
    }
    if(b.selected===null&&!b.analysis&&b.covered===50&&b.top?.length===0){
      quiet++;seen.add(b.day);continue
    }
    if(!valid(b,now)){excluded++;continue}
    seen.add(b.day)
    const {day,selected:symbol,analysis:{rating,completedAt}}=b
    const pick=b.context?.comparison?.technical?.[0]??b.context?.technicalPick
    const technicalPick=SYMBOLS.includes(pick)?pick:null
    function measure(s){
      const bars=bySymbol[s]??[]
      const index=bars.findIndex(row=>row?.day===day)
      return Object.fromEntries(periods.map(h=>{
        const result=evaluate(bars,index,h,{...options,completedAt})
        if(result.status==='invalid')return [h,result]
        const invalid=reason=>[h,{status:'invalid',reason,entryDay:null,exitDay:null,
          grossPct:null,netPct:null,maePct:null,mfePct:null,excess:{SPY:null,QQQ:null}}]
        const start=offsets.get(day)
        const end=result.exitDay?offsets.get(result.exitDay):calendar.length-1
        for(let j=start+1;j<=end;j++){
          const i=index+j-start
          const a=bars[i-1],z=bars[i]
          if(z?.day!==calendar[j])return invalid('missing_stock_session')
          if(!(a.close>0&&z.close>0))return invalid('ohlc')
          if(Math.abs(z.close-a.close)>=a.close*.4)return invalid('close_jump')
        }
        return [h,result]
      }))
    }
    const outcomes=measure(symbol)
    const technicalOutcomes=technicalPick?measure(technicalPick):null
    const paired=[]
    for(const horizon of periods){
      const x=outcomes[horizon], y=technicalOutcomes?.[horizon]
      if(x.status==='ok'&&y?.status==='ok'&&x.entryDay===y.entryDay&&x.exitDay===y.exitDay&&
        Number.isFinite(x.netPct)&&Number.isFinite(y.netPct))
        paired.push({horizon,spreadPct:x.netPct-y.netPct})
    }
    entries.push({day,symbol,technicalPick,completedAt,rating,gate:b.gate,trading_approved:false,
      roles:evidence(b),outcomes,technicalOutcomes,paired})
  }
  entries.sort((a,b)=>b.day.localeCompare(a.day))
  const summary=periods.map(horizon=>{
    const count=entries.filter(e=>e.outcomes[horizon].status==='ok').length
    const pairs=entries.flatMap(e=>e.paired.filter(p=>p.horizon===horizon))
    const pairedCount=pairs.length
    const meanSpreadPct=pairedCount?pairs.reduce((sum,p)=>sum+p.spreadPct,0)/pairedCount:null
    return {horizon,count,pairedCount,meanSpreadPct}
  })
  return {entries,summary,quiet,excluded,roleStats:roleStatsFor(entries)}
}
