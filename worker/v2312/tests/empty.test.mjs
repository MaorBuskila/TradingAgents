import test from 'node:test'
import assert from 'node:assert/strict'
import {emptyBody} from '../lib/alpaca/empty.ts'
for(const [label,body,expected] of [['absent',undefined,true],['empty stream','',true],['additional content','data',false]]) {
  test('body validation '+label,async()=>{
    const request=new Request('https://private.invalid/api/verify',{method:'POST',body})
    assert.equal(await emptyBody(request),expected)
  })
}
