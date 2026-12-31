// Source-to-source transform in memory. Fails on a changed shell.
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
export function bind(src){
  assert.equal(createHash('sha256').update(src).digest('hex'),'a464c716f9e216d636d545000d8dafff462b63b5d33ca233a8fa3a416c6219e0')
  return src.replace('"use client"','"use client"\nimport {Preview,visible as visibleReviews,type Snapshot} from "./Preview"')
    .replace('WatchCenter({today','WatchCenter({snapshot,today')
    .replace('lab}:{today:string','lab}:{snapshot?:Snapshot|null,today:string')
    .replace('  const entries=data?.entries',`  const reports=visibleReviews(snapshot,data)
  const standalone=reports.some(e=>e.symbol===nav.research)&&!watched.some(s=>s.symbol===nav.research)
  const entries=data?.entries`)
    .replace('      {section===\'agents\'&&<AgentCenter',`      <Preview entries={reports} section={section} symbol={nav.research} open={research}/>
      {section==='agents'&&<AgentCenter`)
    .replace("section==='research'&&data&&<Research","section==='research'&&data&&!standalone&&<Research")
}
