import {test} from 'node:test'
import assert from 'node:assert/strict'
import {fixture} from './fixture.mjs'
import {openD1} from './d1.mjs'

const day='2026-12-22'
const source='https://www.sec.gov/Archives/edgar/data/1/123456789012345678/example.htm'
const snapshot={day,entries:['A','B','C','D','E'].map((symbol,i)=>({
  day,symbol,role:['בתיק','בתיק','מחוץ לתיק','מחוץ לתיק','מעקב מתחלף'][i],
  close:100,change:1,summary:'synthetic',notices:[],sources:[source],
  report:{limitations:['synthetic'],evidence:[{source}],trace:[{name:'finish'}]}
}))}
const policy={mode:'five',expected:day}

test('D1 rejects disabled, invalid, unauthorized and unbound access',async t=>{
  const {disk,reader,writer,options}=fixture()
  t.after(()=>disk.close())
  await writer.initialize()
  await writer.put(snapshot)
  for (const patch of [{mode:'off'},{mode:'full'},{expected:'2026-02-31'},{expected:'2026-12-23'}])
    assert.equal(await reader.read({...policy,...patch}),null)
  assert.equal(await reader.read({expected:day}),null)
  for(const user of [null,{userId:'other',email:'owner@example.invalid'},{userId:'test-owner'}])
    assert.equal(await openD1({...options,getChatGPTUser:async()=>user}).read(policy),null)
  disk.exec("UPDATE portfolio_draft SET user_id=NULL")
  assert.equal(await reader.read(policy),null)
  await assert.rejects(writer.put(snapshot),/unbound/)
})

test('D1 idempotent replay and projection across handles, no implicit overwrite',async t=>{
  const {disk,options,writer,reader}=fixture()
  t.after(()=>disk.close())
  await writer.initialize()
  assert.equal(await writer.put(snapshot),1)
  assert.equal(await writer.put(snapshot),0)
  assert.deepEqual(await openD1(options).read(policy),snapshot)
  assert.deepEqual(await reader.read({...policy,mode:'portfolio'}),{day,entries:snapshot.entries.slice(0,2)})
  const modified=structuredClone(snapshot)
  modified.entries[0].close++
  await assert.rejects(writer.put(modified),/conflicting/)
  await assert.rejects(writer.put({...snapshot,holdings:['A']}),/invalid/)
  await assert.rejects(writer.put({...snapshot,entries:[]}),/invalid/)
  assert.deepEqual(await reader.read(policy),snapshot)
})

test('D1 rejects wrong keys, changed payload and swapped session',async t=>{
  const {disk,options,writer,reader}=fixture()
  t.after(()=>disk.close())
  await writer.initialize()
  await writer.put(snapshot)
  assert.equal(await openD1({...options,key:crypto.getRandomValues(new Uint8Array(32))}).read(policy),null)
  disk.exec("UPDATE stage5_reports SET day='2026-12-23'")
  assert.equal(await reader.read({...policy,expected:'2026-12-23'}),null)
  disk.exec("UPDATE stage5_reports SET day='2026-12-22', payload=zeroblob(length(payload))")
  assert.equal(await reader.read(policy),null)
})

import {prerequisites,readiness} from './readiness.mjs'

test('metadata preflight handles missing tables and configuration without requesting secrets',()=>{
 const tables=['portfolio_draft','stage5_reports']
 const keys=['S5_MODE','S5_OWNER','S5_KEY']
 assert.deepEqual(prerequisites({tables:[],keys:[]}),[...tables,...keys])
 assert.deepEqual(prerequisites({tables,keys}),[])
})

test('missing schema and revoked ownership never expose reports or bootstrap tables',async t=>{
 const {disk,options,writer,reader}=fixture()
 t.after(()=>disk.close())
 const env={DB:options.db,S5_MODE:'five',S5_OWNER:options.ownerId,S5_KEY:btoa(String.fromCharCode(...options.key))}
 const probe=(patch={})=>readiness({env,getChatGPTUser:options.getChatGPTUser,expected:day,...patch})
 assert.equal(await probe({env:{}}),'disabled')
 assert.equal(await probe({getChatGPTUser:()=>null}),'identity')
 assert.equal(await probe({env:{...env,S5_KEY:'AA=='}}),'configuration')
 assert.equal(await probe(),'unavailable:stage5_reports')
 assert.equal(await reader.read(policy),null)
 assert.equal(disk.prepare("SELECT count(*) n FROM sqlite_master WHERE name='stage5_reports'").get().n,0)
 await writer.initialize()
 assert.equal(await probe(),'unavailable')
 await writer.put(snapshot)
 disk.exec('PRAGMA query_only=ON')
 assert.equal(await probe(),'readable')
 assert.equal(await probe({env:{...env,S5_MODE:'portfolio'}}),'readable')
 assert.equal(await probe({expected:'2026-12-23'}),'unavailable')
 disk.exec("PRAGMA query_only=OFF; DELETE FROM portfolio_draft")
 assert.equal(await probe(),'unavailable')
 disk.exec('DROP TABLE portfolio_draft')
 assert.equal(await probe(),'unavailable:portfolio_draft')
 assert.equal(await reader.read(policy),null)
})

test('nested non-renderable data is rejected before writing',async t=>{
 const {disk,writer}=fixture()
 t.after(()=>disk.close())
 await writer.initialize()
 for(const change of [e=>e.notices.push({id:'x',message:{}}),
   e=>e.report.evidence[0].value={},e=>e.report.trace[0].reason=['unexpected']]){
   const bad=structuredClone(snapshot)
   change(bad.entries[0])
   await assert.rejects(writer.put(bad),/invalid/)
 }
 assert.equal(disk.prepare('SELECT count(*) n FROM stage5_reports').get().n,0)
})
