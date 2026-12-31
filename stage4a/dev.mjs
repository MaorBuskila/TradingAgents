import {readdirSync,readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {ledger} from './daily.mjs'
import {page} from './ui.mjs'
import assert from 'node:assert/strict'

process.umask(0o077)
const [dir,archive,path,out]=process.argv.slice(2)
const read=file=>JSON.parse(readFileSync(file))
const rows=readdirSync(dir).filter(f=>/^[A-Z]+\.json$/.test(f)).sort().map(f=>{
  const row=read(join(dir,f))
  assert.equal(f,row.symbol+'.json')
  return row
})
const saved=read(archive)
const db=ledger(path)
try{
  const model=await db.run({rows,saved})
  assert.equal(model.reports.length,5)
  const restored=await db.run({rows,research:()=>assert.fail('repeat dispatch')})
  assert.deepEqual(restored,model)
  writeFileSync(out,page(model),{mode:0o600})
  console.log({day:model.day,coverage:model.ranked.length,selected:model.selected,
    imported:model.reports.length,repeatDispatches:0})
} finally {db.close()}
