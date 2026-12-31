import {test} from 'node:test'
import assert from 'node:assert/strict'
import {select} from '../../stage4a/daily.mjs'

test('unchanged ranking moves the fifth slot past previously covered names',()=>{
  const ranked='ABCDEFGH'.split('').map(symbol=>({symbol}))
  const owned=['A','G']
  const last=new Map()
  for(const [i,expected] of ['D','E','F','H','D'].entries()){
    const names=select(ranked,owned,[],last)
    assert.deepEqual(names,['A','G','B','C',expected])
    for(const s of names)last.set(s,String(i+1))
  }
})
