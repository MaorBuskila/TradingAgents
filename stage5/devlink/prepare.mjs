// Local import only. Read the private Site projections over stdin.
import {portfolio} from '../../stage4b/continuity/portfolio.mjs'
import {readFileSync,writeFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import {randomBytes} from 'node:crypto'
import {fixture} from '../private/fixture.mjs'
const [html,out]=process.argv.slice(2)
const input=JSON.parse(readFileSync(0,'utf8'))
const parse=(s,id)=>JSON.parse(s.split('id="'+id+'">')[1].split('</script>')[0])
const pages=parse(readFileSync(html,'utf8'),'days')
const snapshots=[]
for(const page of pages){
 const {day,ranked,reports}=parse(page,'model')
 const {holdings,effectiveAt}=await portfolio(({table_name})=>input[table_name],day+'T21:00:00Z')
 assert(ranked.length===50&&new Set(ranked.map(r=>r.symbol)).size===50)
 const entries=reports.map(({symbol,summary,sources,report},i)=>{
  const r=ranked.find(x=>x.symbol===symbol)
  assert(r.day===day&&report.day===day&&report.symbol===symbol&&report.summary===summary&&report.trading_approved===false)
  assert(holdings.includes(symbol)===(i<2))
  const {limitations,evidence,trace}=report
  return {day,symbol,summary,sources,role:['בתיק','בתיק','מחוץ לתיק','מחוץ לתיק','מעקב מתחלף'][i],
   close:r.metrics.close,change:r.metrics.changePct,notices:[],
   report:{limitations,evidence:evidence.map(({id,label,source,value,unit})=>({id,label,source,value,unit})),
    trace:trace.map(({name,agent,task,reason})=>({name,agent,task,reason}))}}
 })
 const {writer,disk}=fixture()
 await writer.initialize()
 assert.equal(await writer.put({day,entries}),1)
 disk.close()
 snapshots.push({day,entries,effectiveAt,holdings})
}
const secret=randomBytes(32)
const salt=randomBytes(16)
const key=await crypto.subtle.importKey('raw',secret,'HKDF',false,['deriveKey'])
const derived=await crypto.subtle.deriveKey({name:'HKDF',salt,info:new TextEncoder().encode('devlink-v1'),hash:'SHA-256'},key,{name:'AES-GCM',length:256},false,['encrypt'])
const iv=randomBytes(12)
const sealed=await crypto.subtle.encrypt({name:'AES-GCM',iv},derived,new TextEncoder().encode(JSON.stringify(snapshots)))
writeFileSync(out,JSON.stringify([salt,iv,Buffer.from(sealed)].map(b=>b.toString('base64'))),{mode:0o600,flag:'wx'})
process.stdout.write(secret.toString('base64'))
