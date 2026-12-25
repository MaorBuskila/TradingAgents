import {readFileSync,writeFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import {research,reconcile,decisionSample} from '../p030/index.mjs'

class Store {
  version=0
  async get(key){
    if(this.key!==key)return null
    const stored=this.data
    return {etag:String(this.version),json:async()=>JSON.parse(stored)}
  }
  async put(key,data,{onlyIf}){
    if(this.version?onlyIf.etagMatches!==String(this.version):onlyIf.etagDoesNotMatch!=='*')return null
    this.data=data
    this.key=key
    return {etag:String(++this.version)}
  }
}
const run=async n=>{
  const {handle}=await import('../../cloud'+n+'/worker.mjs')
  const capture=JSON.parse(readFileSync(process.env.CAPTURES+'/'+n+'.json'))
  let db=new Store()
  const {prices,bank}=await research(handle,db,{action:'read'})
  assert.equal(prices.eligible,false)
  assert.ok(prices.reasons.includes('unconfirmed_close'))
  assert.equal(bank.eligible,false)
  const calls=n===244?capture.history:[
    {choice:{name:'returns_risk',args:{window:50}},reason:'Check the recorded window.'},
    {choice:{name:'delegate',sources:['sec','news'],args:{agent:'equity',task:'Assess source coverage.',evidence:['e1']},
      report:'The price series [e1] cannot verify reported revenue.'},reason:'Inspect issuer coverage.'},
    {choice:{text:'Price evidence [e1] and the issuer review [e2] require independent confirmation.'},reason:'Summarize limitations.'}
  ]
  let state
  for(const [revision,{choice,reason}] of calls.entries()){
    const req={action:'step',revision,choice_json:JSON.stringify(choice),reason}
    state=(await research(handle,db,req)).state
    assert.equal(state.revision,revision+1)
    db=Object.assign(new Store(),JSON.parse(JSON.stringify(db)))
    const again=(await research(handle,db,req)).state
    assert.ok(again.cached)
    assert.equal(again.attempts,state.attempts)
    assert.deepEqual(again.history,state.history)
    if(n===244||revision===0)assert.equal(state.history.at(-1).answer,capture.history[revision].answer)
  }
  assert.deepEqual(await handle(db,{action:'read'}),state)
  const x=state.envelope
  assert.equal(x.price.final,false)
  assert.equal(x.trading_approved,false)
  assert.equal(x.usage.data_credits,0)
  assert.equal(x.usage.ai_credits,0)
  if(n===245)assert.equal(x.routing[1].kind,'delegate')
  const record={kind:'decision',id:x.decision_id,summary:x.decision.summary}
  assert.equal(decisionSample([record,structuredClone(record)]).decisions.length,1)
  writeFileSync('replay'+n+'.json',JSON.stringify(x))
  console.log(n,state.revision,'steps',x.evidence.length,'evidence items',prices.reasons)
}
let outbound=0
await reconcile({BUCKET:new Store()},async()=>{outbound++;throw Error('provider access')})
assert.equal(outbound,0)
for(const change of [{provider_credits:1},{ai_credits:1}]){
  await assert.rejects(research(async()=>({input:{symbol:'NVDA'},budget:{provider_credits:0,ai_credits:0,...change}}),new Store(),{action:'step'}),/budget/)
}
await run(244)
await run(245)
