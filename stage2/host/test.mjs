// LAB_ENGINE=1 node --experimental-transform-types --test stage2/host/test.mjs
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runHost} from './runner.mjs'
import {catalog,cited} from './tools.mjs'
import {loadData,ciks} from '../data.mjs'

test('worker catalog and citation rules match Stage 2',()=>{
  const source = readFileSync(new URL('../engine.mjs',import.meta.url),'utf8')
  for (const f of [catalog,cited]) assert.ok(source.includes(f.toString()))
})

const live = process.env.LAB_ENGINE==='1'
const native = live ? await import('../../cloud245/engine/advance.mjs') : null
const question='What does this observation support?'
const input=loadData('SOFI')
const bridge=native??{specialists:[],advance:()=>assert.fail('called before approval')}
const act = (revision,name,extra={})=>({revision,name,reason:'Check this observation',...extra})

test('no automatic inference, rejects wrong scope, future inputs and stale decisions',async()=>{
  const {state,context}=await runHost(input,question,{bridge})
  assert.ok(!context.available.includes('finish'))
  assert.equal(context.revision,0)
  await assert.rejects(runHost(input,question+'!',{bridge,state}),/state mismatch/)
  await assert.rejects(runHost(input,question,{bridge,state:{...state,revision:2}}),/state mismatch/)
  await assert.rejects(runHost({...input,filing:loadData('NVDA').filing},question,{bridge}),/invalid filing/)
  await assert.rejects(runHost({...input,filing:{...input.filing,filed:'2030-01-01'}},question,{bridge}),/invalid filing/)
  await assert.rejects(runHost(input,question,{bridge,choose:()=>act(1,'close')}),/invalid choice/)
  await assert.rejects(runHost(input,question,{bridge,choose:()=>act(0,'finish')}),/invalid choice/)
})

for (const symbol of Object.keys(ciks)) {
  test(symbol+' restore and compare all original evaluator outputs',{skip:!live},async()=>{
    const {research}=await import('../engine.mjs')
    const x=loadData(symbol)
    const reference=await research(x,question)
    const steps=reference.trace.map((t,i)=>act(i,t.name,t.name==='finish'?{summary:reference.summary}:{}))
    let stored
    for(const choice of steps) {
      const r=await runHost(x,question,{bridge,state:stored,
        choose:c=>c.revision===choice.revision?choice:null,
        save:(s,expected)=>{
          assert.equal(expected,stored?.revision??0)
          stored=JSON.parse(JSON.stringify(s))
        }})
      assert.deepEqual(r.state,stored)
    }
    const final=await runHost(x,question,{bridge,state:stored,choose:()=>assert.fail('duplicate work')})
    assert.equal(final.status,'done')
    assert.deepEqual(final.report.evidence,reference.evidence)
    assert.equal(final.report.trading_approved,false)
    assert.equal(final.report.engine,'createEngine')
  })
}

test('delegation checks, stale writes and interrupted resume',{skip:!live},async()=>{
  const next=({revision:r})=>r===0?act(r,'filing'):null
  await assert.rejects(runHost(input,question,{bridge,choose:next,save:()=>false}),/save conflict/)
  const {state}=await runHost(input,question,{bridge,choose:next})
  await assert.rejects(runHost(input,question,{bridge,state,choose:()=>act(1,'finish',{summary:'[e2]'})}),/citations/)
  await assert.rejects(runHost(input,question,{bridge,state,choose:()=>act(1,'filing')}),/invalid choice/)
  const result=await runHost(input,question,{bridge,state,choose:({revision:r})=>
    r===1?act(r,'delegate',{agent:'risk',task:'Check coverage limits',report:'Only one quarter [e1].'}):
      act(r,'finish',{summary:'The quarterly fact [e1] has limited coverage [e2].'})})
  assert.equal(result.report.trace[1].agent,'risk')
  assert.equal(result.state.engine.rows[1].tool,'run_agent')
  assert.equal(state.revision,1)
})
