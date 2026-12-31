import assert from 'node:assert/strict'
import {test} from 'node:test'
import {randomBytes} from 'node:crypto'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {chmodSync, mkdtempSync, rmSync, statSync, symlinkSync, writeFileSync} from 'node:fs'
import {openReports,siteIdentity} from './reports.mjs'

function config(t) {
  const dir = mkdtempSync(join(tmpdir(),'stage5-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  return {dir,ownerId:'owner',key:randomBytes(32),authenticate:async()=>null}
}

test('archive requires private file permissions and no links',t=>{
  const c = config(t)
  chmodSync(c.dir,0o755)
  assert.throws(()=>openReports(c),/directory/)
  chmodSync(c.dir,0o700)
  const target = join(c.dir,'outside')
  writeFileSync(target,'',{mode:0o600})
  symlinkSync(target,join(c.dir,'reports.sqlite'))
  assert.throws(()=>openReports(c),/report file/)
  assert.equal(statSync(target).size,0)
})
test('invalid owner, session or key configuration fails before opening', t=>{
  const c = config(t)
  for(const patch of [{ownerId:''},{ownerId:null},{ownerId:' '},{key:Buffer.alloc(8)},
    {authenticate:null},{dir:'relative'}]) assert.throws(()=>openReports({...c,...patch}))
})
test('default off, unsupported modes and malformed session fail before identity lookup',async t=>{
  const c=config(t)
  let calls=0
  const store=openReports({...c, authenticate:async()=>{calls++;throw Error('identity unavailable')}})
  t.after(()=>store.close())
  assert.equal(statSync(join(c.dir,'reports.sqlite')).mode & 0o777,0o600)
  const req = new Request('https://example.invalid/?mode=five&owner=true')
  const expected='2026-12-22'
  for(const policy of [{expected},{expected,mode:'admin'},{expected:'2026-02-30',mode:'five'}]){
    assert.equal((await store.respond(req,policy)).status,404)
  }
  assert.equal((await store.respond(new Request(req,{method:'POST'}),{expected,mode:'five'})).status,404)
  assert.equal(calls,0)
  const answer=await store.respond(req,{expected,mode:'five'})
  assert.equal(calls,1)
  assert.equal(answer.status,404)
  assert.equal(await answer.text(),'')
  assert.match(answer.headers.get('cache-control'),/no-store/)
  assert.match(answer.headers.get('content-security-policy'),/frame-ancestors 'none'/)
})
test('identity adapter uses only pre-bound authenticated user, with no auto-claim',async()=>{
  let user = null, bound = null
  const identify = siteIdentity(async()=>user,{prepare(sql){
    assert.match(sql,/^SELECT user_id FROM portfolio_draft WHERE id='primary' AND user_id=\?$/)
    return {bind(id){
      assert.equal(id,user.userId)
      return {first:()=>({user_id:bound})}
    }}
  }})
  const req=new Request('https://example.invalid/?owner=true',{headers:{
    'oai-authenticated-user-id':'owner','oai-authenticated-user-email':'owner@example.invalid'
  }})
  assert.equal(await identify(req),null)
  user={userId:'owner',email:'owner@example.invalid'}
  assert.equal(await identify(req),null)
  bound='owner'
  assert.equal(await identify(req),'owner')
  user={userId:'other',email:'owner@example.invalid'}
  assert.equal(await identify(req),null)
})
