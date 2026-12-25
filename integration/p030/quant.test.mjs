import test from 'node:test'
import assert from 'node:assert/strict'
import {betaTool,relativeLines} from '../../upstream/dist/tools/risk.js'
import {relativeOf} from '../../upstream/dist/compute/risk.js'
import {correlate} from '../../upstream/dist/compute/correlation.js'

const dates=Array.from({length:121},(_,i)=>new Date(Date.UTC(2025,0,i+1)).toISOString().slice(0,10))
const series=(label,f)=>({label,dates,values:dates.map((_,i)=>f(i)),perYear:365})
const variable=series('variable',i=>100+i%3)
const smooth=series('smooth',i=>100*1.001**i)

for (const asset of [smooth,series('flat',()=>100)]) {
  test(asset.label+' returns leave beta zero and both association metrics undefined',()=>{
    const r=relativeOf(asset,variable)
    assert.equal(r.beta,0)
    assert.equal(r.correlation,null)
    assert.equal(r.r_squared,null)
    assert.equal(correlate([asset,variable],'returns').matrix[0][1],null)
    assert.match(relativeOf(variable,asset).error,/do not vary/)
    assert.match(relativeLines(r,0).join('\n'),/correlation undefined .*R squared undefined/)
  })
}
test('genuine small variance remains measurable',()=>{
  const small=series('small',i=>100*1.001**i*(1+(i%2)*1e-10))
  const r=relativeOf(small,small)
  assert.equal(r.correlation,1)
  assert.equal(r.r_squared,1)
})
test('orthogonal varying returns retain numeric zero',()=>{
  const alternating=series('alternate',i=>[100,101,100,101][i%4])
  const paired=series('pair',i=>[100,101,102.01,101][i%4])
  const r=relativeOf(alternating,paired)
  assert.equal(Math.abs(r.correlation),0)
  assert.equal(r.r_squared,0)
  assert.match(relativeLines(r,0).join('\n'),/correlation 0, R squared 0/)
})
test('compiled beta output enforces jointly nullable correlation and R squared',async()=>{
  const tool=betaTool()
  const input=tool.input.parse({benchmark:variable,assets:[smooth,variable]})
  const {payload}=await tool.run(input,{})
  const checked=tool.output.parse(JSON.parse(JSON.stringify(payload)))
  assert.deepEqual(checked.results.map(r=>[r.correlation,r.r_squared]),[[null,null],[1,1]])
  for (const change of [{correlation:0},{r_squared:0},{correlation:NaN,r_squared:0},
    {correlation:1,r_squared:1.1},{correlation:undefined}]){
    assert.equal(tool.output.safeParse({...payload,results:[{...checked.results[0],...change}]}).success,false)
  }
})
