// Offline only. No real DB, provider traffic, production state or market-day ticks.
import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {readFileSync} from 'node:fs'
import {latest,coverage,profile,sample,reserved,evidenceFor} from '../../lib/research13/store.mjs'
import {baseline,expected,extras,enrich,circuits,approvedReader,community} from '../../lib/research13/supplement.mjs'

const migration=readFileSync(new URL('../../drizzle/0003_research13.sql',import.meta.url),'utf8')
const T=Date.parse('2026-12-24T16:00:00.000Z'),H=3600000
const iso=ms=>new Date(ms).toISOString()
const roleKeys=['news','social','filings']
function fixture(t){
  const network=t.mock.method(globalThis,'fetch',async()=>{throw Error('network forbidden')})
  const db=new DatabaseSync(':memory:')
  db.exec(migration)
  db.exec("CREATE TABLE ta_samples(slot TEXT PRIMARY KEY, payload TEXT); INSERT INTO ta_samples VALUES('trial','unaltered')")
  const calls=[]
  const env={APCA_API_KEY_ID:'SYNTHETIC-KEY-ONLY',APCA_API_SECRET_KEY:'SYNTHETIC-SECRET-ONLY',SEC_USER_AGENT:'dev-test',
    DB:{prepare(sql){
      calls.push(sql)
      const stmt=db.prepare(sql)
      function bind(...args){return {
        bind,async first(){return stmt.get(...args)??null},async all(){return {results:stmt.all(...args),success:true}},
        async run(){return {success:true,meta:stmt.run(...args)}}
      }}
      return bind()
    }}}
  const put=(slot,symbol,data,ms=T)=>db.prepare('INSERT INTO ta_research13(slot,symbol,asOf,captured,payload) VALUES(?,?,?,?,?)')
    .run(slot,symbol,iso(ms),iso(ms),JSON.stringify(data))
  t.after(()=>{
    try{
      assert.equal(network.mock.callCount(),0)
      assert.ok(calls.every(q=>/\bta_research13\b/i.test(q)&&!/\b(?:ta_samples|ta_history|ta_audits|alpaca_check)\b/i.test(q)))
      assert.deepEqual(db.prepare('SELECT * FROM ta_samples').all().map(x=>({...x})),[{slot:'trial',payload:'unaltered'}])
    }finally{db.close()}
  })
  return {env,db,calls,put}
}
function row(symbol='NVDA',asOf=iso(T)){
  const common={symbol,asOf,status:'ready'}
  return {symbol,asOf,captured:asOf,
    news:{...common,sources:[{id:'google',status:'ok'},{id:'yahoo',status:'ok'}],
      channels7d:2,families48h:2,items:['one','two'].map((family,i)=>({family,publishedAt:asOf,
        title:'Nvidia raises guidance '+i,url:'https://example.org/'+family}))},
    social:{...common,sources:[{id:'bluesky',status:'ok',authors:5},{id:'mastodon',status:'ok',authors:5}],score:0},
    filings:{...common,cik:'0001045810',sources:[{id:'SEC-submissions',status:'ok'}],
      filing:{accession:'test-accession',accepted:'2026-11-02T20:15:00Z'},
      facts:{netIncome:{value:1},assets:{value:2},operatingCashFlow:{value:-1}}}}
}
const readers=Object.fromEntries(roleKeys.map(k=>[k,(s,a)=>row(s,a)[k]]))
const opts=(ms=T,overrides={})=>({clock:()=>ms,readers:{...readers,...overrides}})
const refs=(r,t=T)=>evidenceFor(r,t).map(e=>e.ref)
test('all four protected NY windows, inclusive bounds and DST, skip DB and provider calls',async t=>{
  const {env,calls}=fixture(t)
  for(const [date,offset] of [['2026-12-24','-05:00'],['2027-07-01','-04:00']]){
    for(const h of ['09','13','16','20']){
      const tick=Date.parse(date+'T'+h+':30:00'+offset)
      assert.equal(reserved(tick-1),false)
      for(const ms of [tick,tick+10*60000,tick+26*60000-1]){
        assert.ok(reserved(ms))
        assert.equal((await sample(env,'NVDA',opts(ms))).status,'price_window')
      }
      assert.equal(reserved(tick+26*60000),false)
    }
  }
  await assert.rejects(sample(env,'BOGUS',opts()),/invalid_symbol/)
  await assert.rejects(latest(env,'@sec'),/invalid_symbol/)
  assert.equal(calls.length,0)
})
test('concurrent callers share a claim, cached reads persist and expire after 15 minutes',async t=>{
  const {env,db}=fixture(t)
  const settings={}
  const run=opts(T,Object.fromEntries(roleKeys.map(k=>[k,(s,a,v)=>{settings[k]=v;return readers[k](s,a)}])))
  const pair=await Promise.all([sample(env,'NVDA',run),sample(env,'NVDA',run)])
  assert.deepEqual(pair.map(x=>x.status).sort(),['in_progress','stored'])
  assert.deepEqual(settings.news,{APCA_API_KEY_ID:env.APCA_API_KEY_ID,APCA_API_SECRET_KEY:env.APCA_API_SECRET_KEY})
  assert.deepEqual(settings.social,{})
  assert.deepEqual(settings.filings,{SEC_USER_AGENT:env.SEC_USER_AGENT})
  const first=await latest(env,'NVDA')
  assert.equal(first.trading_approved,false)
  assert.equal(first.backtest_eligible,false)
  assert.equal((await sample(env,'NVDA',opts(T+899999))).status,'cached')
  assert.deepEqual(await latest(env,'NVDA'),first)
  assert.equal((await sample(env,'NVDA',opts(T+900000))).status,'stored')
  assert.equal((await latest(env,'NVDA')).asOf,iso(T+900000))
  assert.equal(db.prepare('SELECT count(*) AS n FROM ta_research13').get().n,2)
  const c=await coverage(env)
  assert.deepEqual([c.total,c.checked,c.ready,c.trading_approved],[50,1,{news:1,social:1,filings:1},false])
})
test('provider failures, wrong symbols and credential echoes do not persist as evidence',async t=>{
  const {env}=fixture(t)
  await sample(env,'NVDA',opts(T,{
    news:(s,a,v)=>({...readers.news(s,a),reflected:v.APCA_API_SECRET_KEY}),
    social:()=>{throw Error('private upstream failure')},
    filings:()=>row('AAPL').filings
  }))
  const record=await latest(env,'NVDA')
  assert.ok(roleKeys.every(k=>record[k].status==='missing'))
  assert.doesNotMatch(JSON.stringify(record),/SYNTHETIC|private upstream failure|AAPL/)
  assert.deepEqual(refs(record),[])
  await sample(env,'AAPL',opts(T,{social:()=>null}))
  assert.deepEqual(refs(await latest(env,'AAPL')),['E11','E13'])
})
test('reject corrupted stored identity and unreviewed SEC payloads, no insert on bad digest',async t=>{
  const {env,db,put}=fixture(t)
  await assert.rejects(baseline(env,new TextEncoder().encode('{}')),/manifest_mismatch/)
  assert.equal(db.prepare('SELECT count(*) AS n FROM ta_research13').get().n,0)
  put('bad','NVDA',row('AAPL'))
  await assert.rejects(latest(env,'NVDA'),/wrong_record/)
})
test('three refusals pause affected transport only, skipped receipts do not reset it, expires at 24h',async t=>{
  const {env,put}=fixture(t)
  const refusal=s=>({...row(s),social:{sources:[{id:'bluesky',status:'http_403'}]}})
  for(const [i,s] of ['AAPL','META'].entries())put(s,s,refusal(s),T+i)
  assert.deepEqual(await circuits(env,T+2),{})
  put('MSFT','MSFT',refusal('MSFT'),T+2)
  const paused=await circuits(env,T+3)
  assert.equal(paused.bluesky,'skipped_http_403')
  const calls=[],fn=approvedReader(paused,async url=>calls.push(url))
  await assert.rejects(fn('https://public.api.bsky.app/xrpc/a'),/paused/)
  await assert.rejects(fn('https://not-approved.example/'),/paused/)
  await fn('https://mastodon.social/api/v1/timelines/tag/nvda')
  assert.equal(calls.length,1)
  await sample(env,'NVDA',opts(T+4))
  const record=await latest(env,'NVDA')
  assert.equal(record.social.sources[0].status,paused.bluesky)
  assert.deepEqual(refs(record,T+4),['E11','E13'])
  assert.equal((await circuits(env,T+5)).bluesky,paused.bluesky)
  assert.deepEqual(await circuits(env,T+24*H+10),{})
})
test('evidence has separate lifetimes and blocks future, malformed or insufficient observations',()=>{
  const r=row()
  assert.deepEqual(refs(r),['E11','E12','E13'])
  assert.deepEqual(refs(r,T-1),[])
  assert.deepEqual(refs({...r,captured:'invalid'}),[])
  assert.deepEqual(refs(r,T+6*H+1),['E13'])
  assert.deepEqual(refs(r,T+24*H+1),[])
  r.news.families48h=1
  r.social.sources[0].authors=4
  r.filings.filing.accepted=iso(T+1)
  assert.deepEqual(refs(r),[])
  const b=row()
  b.news.symbol='TSLA'
  b.social.score=null
  delete b.filings.facts.assets
  assert.deepEqual(refs(b),[])
})
test('supplements remain separate, recovered SEC facts require issuer, accession, review and age checks',async t=>{
  const {env,put}=fixture(t)
  t.mock.method(Date,'now',()=>T)
  const r=row(),archived={...r.filings,asOf:iso(T-H)}
  put(expected,'@sec',{NVDA:archived})
  put('context','@community',{observedAt:iso(T),tradestie:{bySymbol:{NVDA:{polarity:1}}},apewisdom:{bySymbol:{AAPL:{mentions:10}}}})
  put('community/'+Math.floor(Date.now()/3600000),'@community',{observedAt:iso(T),tradestie:{bySymbol:{NVDA:{polarity:1}}},apewisdom:{bySymbol:{AAPL:{mentions:10}}}})
  assert.equal((await community(env)).status,'cached_or_in_progress')
  assert.equal((await coverage(env)).checked,0)
  assert.equal(await profile(env,'AAPL'),null)
  r.social.status='missing'
  r.filings={...r.filings,status:'partial',issues:['too_large']}
  put('NVDA','NVDA',r)
  const p=await profile(env,'NVDA'),a=await extras(env)
  assert.equal(p.filings.reviewedAt,iso(T))
  assert.equal(p.directSEC.status,'partial')
  assert.equal(p.community.tradestie.item.polarity,1)
  assert.equal(p.community.apewisdom.item,null)
  assert.deepEqual(refs(p),['E11','E13'])
  assert.equal((await coverage(env)).ready.filings,1)
  assert.deepEqual(refs(p,T+7*24*H),[])
  assert.deepEqual(refs(enrich(r,{...a,asOf:iso(T+1)})),['E11'])
  for(const patch of [{cik:'wrong'},{filing:{accession:'newer'}},{issues:['SEC:identity_mismatch']}]){
    const blocked=enrich({...r,filings:{...r.filings,...patch}},a)
    assert.equal(blocked.filings.status,'partial')
  }
})
