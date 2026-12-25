// Run with the integrated P027 overlays applied.
import test from 'node:test'
import assert from 'node:assert/strict'
import {correlate} from '../../upstream/dist/compute/correlation.js'
import {relativeOf} from '../../upstream/dist/compute/risk.js'

test('constant growth cannot establish diversification, even if relativeOf emits zero',()=>{
  const dates=Array.from({length:121},(_,i)=>new Date(Date.UTC(2025,0,i+1)).toISOString().slice(0,10))
  const series=(label,f)=>({label,dates,values:dates.map((_,i)=>f(i)),perYear:365})
  const smooth=series('constant',i=>100*1.001**i)
  const varying=series('variable',i=>100+i%3)
  const relative=relativeOf(smooth,varying)
  const matrix=correlate([smooth,varying],'returns').matrix
  assert.equal(relative.beta,0)
  assert.equal(relative.correlation,0)
  assert.equal(matrix[0][1],null)
  assert.equal(matrix[1][0],null)
  assert.equal(matrix[1][1],1)
  assert.match(relativeOf(varying,smooth).error,/do not vary/)
})
