import test from 'node:test'
import assert from 'node:assert/strict'
import { agentBundle, roleRequest, roleAudit, ROLES } from '../lib/alpaca/agents.mjs'
import { SYMBOLS } from '../lib/alpaca/adapter.mjs'

// Synthetic weekday fixtures. They make no claim about the exchange calendar.
function sample(){
  const bars=[]
  for(let n=0;bars.length<500;n++) {
    const d=new Date(Date.UTC(2024,9,1+n))
    if([0,6].includes(d.getUTCDay())) continue
    const c=50+n%13
    bars.push({day:d.toISOString().slice(0,10),open:c,low:c-2,high:c+2,close:c,volume:500})
  }
  return bars
}
const bars=sample(), b=agentBundle('NVDA',bars)
const ids=['market','social','news','fundamentals','bull','bear','research_manager',
  'trader','aggressive','conservative','neutral','portfolio_manager']
function fakeReplies(){
  return Object.fromEntries(ids.map(id=>{
    if(id==='trader') return [id,{action:'Hold',reasoning:'Fixture [E1]'}]
    if(id==='research_manager') return [id,{recommendation:'Hold',rationale:'Fixture [E1]',strategic_actions:'Fixture'}]
    if(id==='portfolio_manager') return [id,{rating:'Hold',executive_summary:'Fixture [E1]',investment_thesis:'Fixture'}]
    return [id,['fundamentals','social','news'].includes(id)?'Insufficient evidence':'Fixture '+id+' [E1] [E2]']
  }))
}

test('all nine values match pinned Python pandas EWM and rolling reference',()=>{
  const expected={rsi_14:55.91288816499283,atr:5.023963944205129,
    macd:0.18984650431337968,macds:0.05853093930646947,macdh:0.13131556500691022,
    close_20_sma:56.95,close_50_sma:56.1,close_100_sma:56.07,close_200_sma:56.01}
  assert.deepEqual(Object.keys(b.indicators),Object.keys(expected))
  for(const [k,v] of Object.entries(expected))assert.ok(Math.abs(v-b.indicators[k])<1e-10,k)
  assert.equal(b.barCount,500)
  assert.equal(b.firstDay,bars[0].day)
  assert.equal(b.day,bars.at(-1).day)
  assert.equal(b.rsi.optimized,false)
})

test('all 50 symbols expose the same 12 ids and only declared inputs',()=>{
  assert.deepEqual(ROLES,ids)
  assert.equal(SYMBOLS.length,50)
  for(const symbol of SYMBOLS){
    const bundle=agentBundle(symbol,bars)
    assert.deepEqual(bundle.roles.map(r=>r.id),ids)
    assert.equal(bundle.evidence[0].symbol,symbol)
    assert.equal(bundle.evidence[0].tool,'get_stock_data')
    assert.equal(bundle.evidence[0].ref,'E1')
    assert.equal(bundle.trading_approved,false)
    assert.equal(bundle.gate,'Wait')
    assert.equal(bundle.backtest_eligible,false)
  }
})

test('reject incomplete, mixed, unordered, malformed and duplicated bars',()=>{
  assert.throws(()=>agentBundle('NOT_A_MEMBER',bars))
  assert.throws(()=>agentBundle('NVDA',bars.slice(1)))
  assert.throws(()=>agentBundle('NVDA',bars.toReversed()))
  for(const patch of [{symbol:'AMD'},{day:'2026-02-30'},{day:'2026-08-30'},{day:bars.at(-2).day},
    {close:Infinity},{volume:0},{low:121},{high:0},{open:NaN},{volume:'20'}]){
    assert.throws(()=>agentBundle('NVDA',[...bars.slice(0,-1),{...bars.at(-1),...patch}]))
  }
})

test('new trading day rolls 500 rows forward, unrelated fields are ignored',()=>{
  const next={...bars.at(-1),day:'2026-09-01',privateField:'do not forward'}
  const nextBundle=agentBundle('NVDA',[...bars,next])
  assert.deepEqual(nextBundle,agentBundle('NVDA',[...bars.slice(1),next]))
  assert.ok(!JSON.stringify(nextBundle).includes(next.privateField))
  assert.notEqual(nextBundle.day,b.day)
  assert.notEqual(nextBundle.indicators.close_20_sma,b.indicators.close_20_sma)
})

test('analysts have isolated prompts and missing non-price channels receive no quotes',()=>{
  const market=roleRequest(b,'market')
  assert.deepEqual(market.tools,['get_stock_data','get_indicators'])
  assert.equal(market.evidence.length,10)
  assert.match(market.messages[0].content,/ADAPTIVE RSI OPTIMIZATION RESULTS \(default\)/)
  assert.match(market.messages[0].content,/up to \*\*8 indicators\*\*/)
  const all=fakeReplies()
  for(const id of ['news','social','fundamentals']){
    const p=roleRequest(b,id,all)
    assert.deepEqual(p.missing,p.tools)
    assert.deepEqual(p.evidence,[])
    assert.ok(!JSON.stringify(p.messages).includes('Fixture market'))
  }
  assert.throws(()=>roleRequest(b,'bull',{market:'Text [E1]'}))
  assert.throws(()=>roleRequest(b,'unknown'))
})

test('all 12 scoped templates render in order with matching schemas and upstream reports',()=>{
  const all=fakeReplies(), prior={}
  for(const id of ids){
    const p=roleRequest(b,id,prior)
    assert.equal(p.id,id)
    assert.ok(p.dependsOn.every(k=>Object.hasOwn(prior,k)))
    assert.ok(p.source.endsWith('.py'))
    assert.ok(p.messages.every(m=>!/{[a-z_]+}/.test(m.content)))
    assert.ok(p.messages.at(-1).content.includes('NVDA '+b.day))
    if(id==='bear') assert.ok(p.messages[0].content.includes('Fixture bull'))
    if(id==='research_manager') assert.ok(p.schema.recommendation.enum.includes('Overweight'))
    if(id==='trader') assert.deepEqual(p.schema.action.enum,['Buy','Hold','Sell'])
    if(id==='portfolio_manager') assert.ok(p.schema.rating.required)
    prior[id]=all[id]
  }
  const audit=roleAudit(b,prior)
  assert.equal(audit.supplied,12)
  assert.equal(audit.supported,9)
  assert.ok(audit.waitReasons.includes('price_unverified'))
  assert.equal(audit.decision,'Wait')
  assert.equal(audit.trading_approved,false)
})

test('no successful quote citation can be invented or silently forwarded from missing channels',()=>{
  const outputs=fakeReplies()
  outputs.news='unsupported claim [E1]'
  outputs.market='no price [E2]'
  const request=roleRequest(b,'bull',outputs)
  assert.deepEqual(request.evidence,[])
  assert.ok(!request.messages[0].content.includes('unsupported claim'))
  const result=roleAudit(b,outputs)
  assert.ok(result.waitReasons.includes('news:out_of_scope'))
  assert.ok(result.waitReasons.includes('market:missing_price'))
  assert.ok(result.waitReasons.includes('bull:no_supported_citation'))
  assert.equal(result.supported,0)
})

test('structured replies and prose are different contracts, outputs do not prove execution',()=>{
  assert.equal(roleAudit(b).supplied,0)
  const reports=fakeReplies()
  reports.trader.action='Wait'
  reports.portfolio_manager='Fixture [E1]'
  const result=roleAudit(b,reports)
  assert.ok(result.waitReasons.includes('trader:invalid_shape'))
  assert.ok(result.waitReasons.includes('portfolio_manager:invalid_shape'))
  assert.equal(result.decision,'Wait')
})

test('all twelve roles reject a changed price snapshot while keeping scoped evidence',()=>{
  const price={source:b.source,basis:b.basis,priceId:'a'.repeat(64)}
  const packet={...b,price},all=fakeReplies(),prior={}
  for(const id of ids){
    assert.throws(()=>roleRequest(packet,id,prior,'b'.repeat(64)),/price_snapshot_changed/)
    const r=roleRequest(packet,id,prior,price.priceId)
    assert.deepEqual(r.price,price)
    assert.deepEqual(r.evidence,roleRequest(b,id,prior).evidence)
    prior[id]=all[id]
  }
})
