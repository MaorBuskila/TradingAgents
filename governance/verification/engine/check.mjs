// Node 22+, Git. Explicit local inputs. No network or working tree mutation.
import {strict as assert} from 'node:assert'
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'

function pinned(root, path, digest) {
  const bytes = readFileSync(join(root, path))
  assert.equal(createHash('sha256').update(bytes).digest('hex'), digest, path)
  return bytes
}
const [base, review] = process.argv.slice(2)
assert(base && review, 'Pass local ENGINE and INT-029 roots')
const file = 'cloud2432/lib/tauric32/audit.mjs'
const source = pinned(base, file, '0ee40f07a90dbc915993840c6df15b1ba31e18911e2475c4b9eb71f6ce66c10e')
const patch = pinned(review, 'integration/p029/engine.patch', 'f208274e2350808a1c9892808fab0feb653c80aa7af4aa63b9d159fcd07f582e')
globalThis.fetch = () => { throw Error('network disabled') }

async function probe(fn, variant) {
  const accession = variant === 'missing' ? undefined : '0001045810-26-123456'
  const start = {data:0, ai:0}
  const report = {status:'finished',attempts:30,coverage:{filing:{accession}},
    stages:[{before:start,after:{data:10,ai:0}}, {before:{data:10,ai:0},after:{data:20,ai:0}},
      {before:{data:20,ai:0},after:{data:30,ai:0}}]}
  const rows = ['Assets','Revenues','NetIncomeLoss'].map(tag => ({
    key:'us-gaap:'+tag, values:[{accession, period:{end:'2026-10-25', start:tag==='Assets'?null:'2026-07-27'},
      unit:{currency:'USD',kind:'currency',multiplier:10}, value:variant==='overflow'?1e308:10}]}))
  if (variant==='duplicate') rows.push(rows[0])
  if (variant==='wrong-id') rows[0].values[0].accession='0001045810-26-123457'
  const prefix = 'engine/2432/dec24-meter2/'
  const db = new Map([[prefix+'report', JSON.stringify(report)]])
  if (variant==='legacy') db.set(prefix+'sec/result',JSON.stringify({status:'complete',accession,
    facts:{Assets:100, Revenues:100, NetIncomeLoss:100}}))
  const env = {TAURIC_KEY:'offline', BUCKET:{
    async get(k){return db.has(k)?{json:async()=>JSON.parse(db.get(k))}:null},
    async put(k,v,o){if(o?.onlyIf && db.has(k)) return null; db.set(k,v); return true}
  }}
  let calls = 0
  const send = async url => {
    calls++
    const post = calls===3
    const data = ({rollback:5, limit:99, over:99}[variant] ?? 30) + (post?(variant==='over'?2:1):0)
    const body = url.includes('/account/usage') ?
      {account:{pools:[{id:'data',used:data,allowance:3000,held:0},{id:'ai',used:post&&variant==='ai'?1:0}]}} :
      {instrument:{key:variant==='wrong-symbol'?'security:MSFT':'security:NVDA',currency:'USD'},data:rows}
    return {status:200,ok:true,json:async()=>JSON.parse(JSON.stringify(body))}
  }
  const output = await fn(env,send)
  const count = calls
  const replay = await fn(env,send)
  assert.equal(calls,count,'replay dispatch: '+variant)
  assert.equal(replay.status==='complete', output.status==='complete','replay verdict: '+variant)
  return [output.status ?? output.error, calls]
}

const dir = mkdtempSync(join(tmpdir(),'int029-'))
try {
  mkdirSync(join(dir,'cloud2432/lib/tauric32'),{recursive:true})
  writeFileSync(join(dir,file),source)
  const load = async label => (await import(pathToFileURL(join(dir,file)).href+'?'+label)).reconcile
  const original = await load('base')
  execFileSync('git',['apply','-'],{cwd:dir,input:patch})
  const patched = await load('patched')
  for (const variant of ['missing','ai','overflow'])
    assert.deepEqual(await probe(original,variant),['complete',3],variant)
  const expected = {valid:['complete',3], missing:['invalid_accession',0], ai:['stopped',3],
    overflow:['partial',3], duplicate:['partial',3], 'wrong-id':['partial',3],
    legacy:['stopped',0], limit:['complete',3], over:['stopped',3]}
  for (const [variant, verdict] of Object.entries(expected))
    assert.deepEqual(await probe(patched,variant),verdict,variant)
  console.log('Reproduced 3 original failures. Passed 9 patched cases including replay.')
  const gaps = []
  for (const variant of ['rollback','wrong-symbol']) {
    const [status,calls] = await probe(patched,variant)
    console.log(variant,status,calls)
    if (status==='complete') gaps.push(variant)
  }
  execFileSync('git',['apply','-'],{cwd:dir,input:readFileSync(new URL('./candidate.patch',import.meta.url))})
  const candidate = await load('candidate')
  for (const [variant, verdict] of Object.entries({...expected,rollback:['stopped',1],
      'wrong-symbol':['stopped',3]}))
    assert.deepEqual(await probe(candidate,variant),verdict,variant)
  console.log('Candidate overlay passed 11 cases including replay. Not applied to ENGINE.')
  if (gaps.length) {
    console.error('HOLD:',gaps.join(', '))
    process.exitCode = 2
  }
} finally { rmSync(dir,{recursive:true,force:true}) }
