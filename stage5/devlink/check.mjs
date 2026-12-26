import {fixture} from '../private/fixture.mjs'
import {review} from './review.mjs'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
const sealed=JSON.parse(readFileSync(process.argv[2]))
const {options,disk}=fixture()
disk.exec('DROP TABLE portfolio_draft')
const env={DB:options.db,S5_MODE:'five',S5_OWNER_EMAIL:'owner@example.invalid',S5_KEY:readFileSync(0,'utf8').trim()}
const run=(get=options.getChatGPTUser)=>review(env,get,sealed)
assert.equal(await run(()=>null),null)
assert.equal(await run(()=>({email:'other@example.invalid',userId:'guest'})),null)
assert.equal(disk.prepare("SELECT count(*) n FROM sqlite_master WHERE type='table'").get().n,0)
const result=await run()
assert.deepEqual(result.map(d=>d.entries.length),[5,5,5])
assert.deepEqual(await run(),result)
assert.equal(await run(()=>({email:env.S5_OWNER_EMAIL,userId:'changed'})),null)
env.S5_MODE='portfolio'
assert.deepEqual((await run()).map(d=>d.entries.length),[2,2,2])
env.S5_MODE='off'
assert.equal(await run(),null)
assert.equal(disk.prepare('SELECT count(*) n FROM stage5_reports').get().n,3)
disk.close()
console.log('PASS private replay')
