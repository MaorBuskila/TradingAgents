import test from 'node:test'
import assert from 'node:assert/strict'
import {validateInput,validateTransition} from './gate.mjs'

const bars=['2026-12-23','2026-12-24'].map(day=>({day,symbol:'NVDA',close:8}))
const input={symbol:'NVDA',currency:'USD',basis:'raw',source:'test',bars,history50:structuredClone(bars),
  dataQuality:{mode:'historical',asOf:'2026-12-25T23:00:00Z',expectedDay:'2026-12-24',priceFinal:false,requests:6},
  quality:{independentConfirmation:false},sources:{prices:{date:'2026-12-24',origin:'archive'},
    sec:{date:'2026-12-09',period:'2026-10-25',accession:'0001045810-26-000101',usd_millions:{revenue:5,net_income:1}}}}
test('raw closes stay ineligible regardless of corroboration',()=>{
  assert.equal(validateInput(input).eligible,false)
  const fresh=structuredClone(input)
  fresh.sources.prices.origin='refresh'
  fresh.dataQuality.mode='unconfirmed'
  assert.equal(validateInput(fresh).eligible,false)
  fresh.dataQuality.mode='verified'
  fresh.dataQuality.priceFinal=true
  assert.throws(()=>validateInput(fresh),/confirmation/)
  fresh.quality.independentConfirmation=true
  assert.equal(validateInput(fresh).eligible,false)
})
test('reject inconsistent bars, issuer, finality, credits or time',()=>{
  for(const change of [x=>x.currency='GBP',x=>x.symbol='MSFT',x=>x.basis='split',x=>x.bars[1].symbol='X',
    x=>x.history50[0].day='2026-12-24',x=>x.bars[1].day='2026-12-29',x=>x.history50[1].close=7,
    x=>x.sources.sec.accession='0001111111-26-000101',x=>x.sources.sec.usd_millions.revenue=Infinity,
    x=>x.dataQuality.priceFinal=true,x=>x.dataQuality.requests=-1,x=>x.dataQuality.requests=10,
    x=>x.meter={data_credits:1,ai_credits:0},x=>x.usage={data_credits:0,ai_credits:1}]){
    const copy=structuredClone(input)
    change(copy)
    assert.throws(()=>validateInput(copy),/INT-030/)
  }
})
test('terminal run identity, immutable inputs, monotonic attempts and zero spend',()=>{
  const before={run:'test',input,input_id:'input',symbol:'NVDA',question:'test',status:'open',
    revision:1,attempts:1,elapsed_ms:5,budget:{provider_credits:0,ai_credits:0,max_attempts:18}}
  const next={...before,status:'completed',revision:2,attempts:2,envelope:{run_id:'test',input_id:'input',
    symbol:'NVDA',decision_id:'test.decision',trading_approved:false,price:{final:false},resume:{revision:2},
    usage:{requests:6,data_credits:0,ai_credits:0}}}
  validateTransition(before,next)
  for(const change of [x=>x.input.priceId='changed',x=>x.run='other',x=>x.attempts=1,x=>x.elapsed_ms=1,
    x=>x.budget.provider_credits=2,x=>x.envelope.trading_approved=true,x=>x.envelope.price.final=true,
    x=>x.envelope.usage.ai_credits=1,x=>x.envelope.usage.requests=0,x=>x.envelope.resume.revision=3]){
    const copy=structuredClone(next)
    change(copy)
    assert.throws(()=>validateTransition(before,copy),/INT-030/)
  }
})
