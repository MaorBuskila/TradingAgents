import test from 'node:test'
import assert from 'node:assert/strict'
import {advance,specialists} from './advance.mjs'

const persisted=({checkpoint,rows})=>JSON.parse(JSON.stringify({checkpoint,rows}))
const calc={name:'calc',args:{expression:'2*5',values:{}}}
const request=agent=>({name:'delegate',args:{agent,task:'Assess the supplied number in context.',evidence:['e1']},
  report:'10 [e1] is a single observation.'})

test('native run_agent consumes the restored calculation in each available catalog context',async()=>{
  const saved=persisted(await advance(null,'Calculate',calc))
  assert.ok(specialists.length>0)
  for(const agent of specialists){
    const routed=await advance(saved,'Interpret',request(agent))
    assert.deepEqual(routed.delegation,{agent,status:'completed'})
    assert.equal(routed.rows.length,2)
    assert.equal(routed.rows[1].tool,'run_agent')
    assert.equal(routed.rows[1].payload.agent,agent)
    assert.equal(routed.rows[1].payload.report,request(agent).report)
    assert.deepEqual(routed.rows[1].args.evidence,['e1'])
    assert.match(routed.answer,/^\[e2\] run_agent /)
    const result=await advance(persisted(routed),'Conclude',{text:'More observations needed [e2].'})
    assert.equal(result.answer,'More observations needed [e2].')
    assert.equal(result.rows.length,2)
  }
  assert.equal(saved.rows.length,1)
})

test('data in the brief works without fabricated earlier computation or a forced decision',async()=>{
  const result=await advance(null,'Review',{name:'delegate',args:{agent:'macro',task:'Check the supplied dated announcement.'},
    report:'The date is outside the window.'})
  assert.match(result.answer,/^\[e1\] run_agent macro /)
  const noDelegation=await advance(null,'Clarify',{text:'What date do you want?'})
  assert.equal(noDelegation.rows.length,0)
  assert.equal(noDelegation.answer,'What date do you want?')
})

test('refuses unavailable sources, unknown specialists and unsupported handoff citations',async()=>{
  await assert.rejects(advance(null,'X',{name:'news',args:{}}),/Unsupported/)
  await assert.rejects(advance(null,'X',request('unregistered')),/Invalid specialist/)
  await assert.rejects(advance(null,'X',request('risk')),/Unknown evidence/)
  const saved=persisted(await advance(null,'Calculate',calc))
  await assert.rejects(advance(saved,'X',{...request('risk'),report:'Claim [e2]'}),/Unsupported specialist citation/)
})
