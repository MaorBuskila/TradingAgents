// Opt-in arithmetic only. The free-form research route retains its own host.
import {read,step} from './session.mjs'

function metric(turn) {
  const id=turn.answer.match(/^\[e\d+\]/)?.[0]
  const value=Number(turn.answer.match(/^value: ([-+\d.eE]+)$/m)?.[1])
  if(!id||!Number.isFinite(value))throw Error('missing computed evidence')
  return value.toFixed(2)+'% '+id
}

function next(s){
  const {history50:bars,sources,dataQuality}=s.input
  const first=bars[0],last=bars.at(-1),sec=sources.sec
  const calc=(expression,values,source)=>({name:'calc',args:{expression,values},sources:[source]})
  if(s.revision===0)return {
    reason:'Compute raw close-to-close change across the collected window.',
    choice:calc('100 * (last / first - 1)',{last:last.close,first:first.close},'prices')
  }
  if(sec&&s.revision===1)return {
    reason:'Compute net margin for the available SEC reporting period.',
    choice:calc('100 * income / revenue',{income:sec.usd_millions.net_income,revenue:sec.usd_millions.revenue},'sec')
  }
  const text=[
    'NVDA deterministic metrics only. No LLM or trading recommendation.',
    bars.length+' raw closes ('+dataQuality.mode+'), '+first.day+' to '+last.day+
      ', last USD '+last.close+'. Price change '+metric(s.history[0])+'.',
    sec?'SEC period ending '+sec.period+' (filed '+sec.date+', '+(sec.origin==='archive'?'archived':'latest status unverified')+'). Net margin '+metric(s.history[1])+'.':'SEC margin unavailable.'
  ].join('\n')
  return {reason:'Report only calculated metrics with dated evidence.',choice:{text}}
}

export async function metrics(db,run){
  if(typeof run!=='string'||!run.startsWith('metrics-'))throw Error('dedicated metrics run required')
  let s=await read(db,run)
  // Each successful step commits one revision. Rebuilding the same request
  // from persisted input lets session.step deduplicate or reclaim it.
  for(let i=0;i<=3;i++){
    if(s.mode!=='metrics'||s.symbol!=='NVDA'||s.assignment||s.revision!==s.history.length)
      throw Error('unexpected metrics state')
    if(s.status!=='open')return s
    if(i===3||s.revision>(s.input.sources.sec?2:1))throw Error('metrics step limit')
    try{
      s=await step(db,{run,revision:s.revision,actor:'manager',...next(s)})
    }catch(e){
      if(!['busy','pending','revision conflict','lost reservation'].includes(e.message))throw e
      return read(db,run)
    }
  }
}
