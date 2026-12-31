// Local integration test. No site, account or network access.
import assert from 'node:assert/strict'
import {mkdirSync,readFileSync} from 'node:fs'
import {randomBytes} from 'node:crypto'
import {DatabaseSync} from 'node:sqlite'
import {join} from 'node:path'
import {openReports,siteIdentity} from './reports.mjs'
import {review} from '../index.mjs'
import {renderBrief} from '../ui.mjs'

const [prices,ledger,dir,...dates] = process.argv.slice(2)
assert(dates.length>0)
mkdirSync(dir,{mode:0o700}) // Refuse any existing directory before fault injection.
const tsv = readFileSync(new URL('../sm063-latest.tsv',import.meta.url),'utf8')
const db = new DatabaseSync(':memory:')
db.exec("CREATE TABLE portfolio_draft(id TEXT PRIMARY KEY,user_id TEXT); INSERT INTO portfolio_draft VALUES('primary','test-owner')")
const adapter = {prepare:q=>({bind:id=>({first:()=>db.prepare(q).get(id)})})}
let user = null
const config = {dir, ownerId:'test-owner', key:randomBytes(32), authenticate:siteIdentity(async()=>user, adapter)}
const request = new Request('https://example.invalid/?owner=true&mode=five',{headers:{'oai-authenticated-user-id':'test-owner'}})
const store = openReports(config)
for (const date of dates) {
  const args = {prices,ledger,date,tsv}
  assert.equal(store.ingest(args),1)
  assert.equal(store.ingest(args),0)
  assert.throws(()=>store.ingest({...args,tsv:undefined}),/different snapshot/)
}
store.close()
const restored = openReports(config)
async function deny(policy, target=restored) {
  const response = await target.respond(request,policy)
  assert.equal(response.status,404)
  assert.equal(await response.text(),'')
  assert(response.headers.get('cache-control').includes('no-store'))
}
for (const expected of dates) {
  const policy = {expected,mode:'five'}
  user = null
  await deny(policy)
  user = {userId:'other',email:'other@example.invalid'}
  await deny(policy)
  user = {userId:'test-owner',email:'owner@example.invalid'}
  await deny({expected})
  await deny({...policy,expected:'2099-01-01'})
  const view = review(prices,ledger,expected,tsv)
  for (const [mode,count] of [['portfolio',2],['five',5]]) {
    const result = await restored.respond(request,{expected,mode})
    assert.equal(result.status,200)
    assert(result.headers.get('cache-control').includes('no-store'))
    assert.equal(await result.text()===renderBrief({...view,reports:view.reports.slice(0,count)}),true)
  }
}
const active = {expected:dates[0],mode:'five'}
const wrong = openReports({...config,key:randomBytes(32)})
await deny(active,wrong)
wrong.close()
const changed = openReports({...config,ownerId:'other',authenticate:async()=>'other'})
await deny(active,changed)
changed.close()
db.exec('UPDATE portfolio_draft SET user_id=NULL')
await deny(active)
db.exec("UPDATE portfolio_draft SET user_id='test-owner'")
const disk = new DatabaseSync(join(dir,'reports.sqlite'))
disk.prepare('UPDATE reports SET ciphertext=zeroblob(length(ciphertext)) WHERE day=?').run(active.expected)
disk.close()
await deny(active)
restored.close()
db.close()
config.key.fill(0)
console.log('PASS private historical rebuild, restart, authorization, 2/5/off, conflict, tamper. Days:',dates.length)
