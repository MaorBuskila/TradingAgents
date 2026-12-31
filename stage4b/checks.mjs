import {mkdtempSync,writeFileSync,copyFileSync,readFileSync,rmSync,existsSync} from 'node:fs'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import assert from 'node:assert/strict'
const [panel,src]=process.argv.slice(2)
const dir=mkdtempSync(join(tmpdir(),'dev-check-'))
const app=fileURLToPath(new URL('./run.mjs',import.meta.url))
const run=()=>spawnSync(process.execPath,[app,panel,dir,'current'],{encoding:'utf8'})
const path=f=>join(dir,f)
try{
  for(const f of ['config.json','refresh.json']) copyFileSync(join(src,f),path(f))
  assert.notEqual(run().status,0)
  assert(!existsSync(path('host.sqlite')))
  copyFileSync(join(src,'host.sqlite'),path('host.sqlite'))
  const original=readFileSync(path('host.sqlite'))
  const input=JSON.parse(readFileSync(path('refresh.json')))
  for(const corrupt of [r=>r.at='2020-01-01',r=>r.portfolioAsOf='2999-01-01',r=>r.historical=true,
     r=>r.day='2000-02-01',r=>r.ids[Object.keys(r.ids)[0]]='mismatch']){
    const record=structuredClone(input)
    corrupt(record)
    writeFileSync(path('refresh.json'),JSON.stringify(record))
    assert.notEqual(run().status,0)
    assert(!existsSync(path('brief.html')))
  }
  writeFileSync(path('refresh.json'),JSON.stringify(input))
  writeFileSync(path('writer.lock'),'test')
  assert.notEqual(run().status,0)
  rmSync(path('writer.lock'))
  const ok=run()
  assert.equal(ok.status,0,ok.stderr)
  assert.match(ok.stdout,/reused: true/)
  assert.deepEqual(readFileSync(path('host.sqlite')),original)
  console.log('Seven invalid states blocked, complete session reused, identical ledger')
}finally{rmSync(dir,{recursive:true,force:true})}
