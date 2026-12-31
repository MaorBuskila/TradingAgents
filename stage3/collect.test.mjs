import {test} from 'node:test'
import assert from 'node:assert/strict'
import {collect} from './collect.mjs'
const read=({symbol,offset,priceId='one'})=>({symbol,offset,priceId,total:500,bars:Array(100).fill(offset)})
test('pin pages and exclude the first page',async()=>{
  const data=await collect('X',read)
  assert.equal(data.bars.length,300)
  assert.equal(data.bars[0],200)
  assert.equal(data.bars.at(-1),400)
})
test('refuse page drift',async()=>{
  for(const bad of [{symbol:'Y'},{offset:100},{bars:[]},{priceId:'two'}])
    await assert.rejects(collect('X',a=>({...read(a),...a.offset===300?bad:{}})))
})
