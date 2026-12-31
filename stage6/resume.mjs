// Worker for stability.mjs. Inputs are private copies of recorded Dev decisions.
import {readFileSync,existsSync} from 'node:fs'
import {join} from 'node:path'
import assert from 'node:assert/strict'
import {session} from '../stage4b/continuity/session.mjs'
import {loadPanel} from '../stage5/data.mjs'

const [prices, dir, day, mode] = process.argv.slice(2)
assert(/^\d{4}-\d\d-\d\d$/.test(day) && ['interrupt','recover','repeat'].includes(mode))
const read = file=>JSON.parse(readFileSync(join(dir,file)))
const source = read(day+'.json')
const decisions = read(day+'.choices.json')
assert.equal(source.cutoff.slice(0,10),day)
let calls=0
const rows=loadPanel(prices,day)
const result=await session({dir,rows,source,choose:async ({symbol,revision})=>{
  assert.notEqual(mode,'repeat','replay tried to dispatch')
  if(mode==='interrupt' && revision===1){
    assert.equal(calls,1)
    assert(existsSync(join(dir,day,symbol+'.json')))
    process.exit(73) // intentional process death while the independent SQLite guard is held
  }
  const choice=decisions[symbol]?.[revision]
  assert(choice,'missing saved decision')
  calls++
  return choice
}})
console.log(JSON.stringify({count:result.count,dispatched:result.dispatched,resumed:result.resumed,calls}))
