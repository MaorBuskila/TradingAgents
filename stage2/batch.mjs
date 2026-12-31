// Inject a free, read-only host. No scheduler, provider fallback or deployment.
import {Queue} from './queue.mjs'
import {research} from './engine.mjs'
import {loadData} from './data.mjs'
import {refreshHistorical} from './data/refresh.mjs'
import {render} from './ui/render.mjs'

export async function batch({file,requests,choose,read,upstream=true}){
  if(typeof choose!=='function') throw Error('research host unavailable')
  if(new Set(requests.map(r=>r.symbol)).size!==requests.length) throw Error('duplicate symbol in view')
  const q=new Queue(file)
  try{
    for(const {id,symbol,question} of requests) q.add(id,symbol,question)
    const load=read?s=>refreshHistorical(s,loadData(s).day,read):loadData
    await q.drain(load,(d,question,resume)=>research(d,question,{choose:resume(choose),upstream}),requests.map(r=>r.id))
    const reports=[],pending=[]
    for(const {id} of requests){
      const {state,report,error}=q.get(id)
      if(state==='done')reports.push(JSON.parse(report))
      else pending.push({id,state,error})
    }
    return {reports,pending,html:render(reports)}
  }finally{q.close()}
}
