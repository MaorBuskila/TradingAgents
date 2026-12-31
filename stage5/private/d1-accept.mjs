// Offline D1-compatible SQLite fixture and the real 4C projection.
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import assert from 'node:assert/strict'
import {fixture} from './fixture.mjs'
import {loadPanel} from '../data.mjs'
import {readSession} from '../engine.mjs'
import {project} from '../../stage4c/gate.mjs'

const [prices,ledger,...dates]=process.argv.slice(2)
assert(dates.length)
const {writer,reader,disk}=fixture()
await writer.initialize()
const last=new Map()
let previous=[]
for (const expected of dates) {
  const rows=loadPanel(prices,expected)
  const {account,filings,cutoff}=JSON.parse(readFileSync(join(ledger,expected+'.json')))
  const reports=readSession(ledger,rows,expected).reports.map(r=>r.report)
  const snapshot=project({owner:true,mode:'five',expected,load:()=>({account,filings,cutoff,rows,previous,last,reports})})
  assert(snapshot?.entries.length===5)
  assert.equal(await writer.put(snapshot),1)
  assert.equal(await writer.put(snapshot),0)
  assert.equal(await reader.read({expected}),null)
  const whole=await reader.read({expected,mode:'five'})
  const pair=await reader.read({expected,mode:'portfolio'})
  assert(JSON.stringify(whole)===JSON.stringify(snapshot))
  assert(JSON.stringify(pair)===JSON.stringify({day:expected,entries:snapshot.entries.slice(0,2)}))
  for(const r of reports)last.set(r.symbol,expected)
  previous=reports
}
disk.close()
console.log('PASS D1 fixture with validated 4C snapshots, 2/5/off, idempotent import. Days:',dates.length)
