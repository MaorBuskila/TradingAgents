import test from 'node:test'
import assert from 'node:assert/strict'
import {agentBundle,roleRequest,roleAudit} from '../../lib/alpaca/agents.mjs'
import {connect} from '../../lib/research13/bridge.mjs'
import {supplementNews} from '../../lib/research13/news.mjs'
const stamp='2026-12-24T17:00:00.000Z',now=Date.parse(stamp)
const list=[]
for(let i=0;list.length<500;i++){
 const d=new Date(Date.UTC(2026,11,23)-86400000*i)
 if(d.getUTCDay()%6!==0)list.unshift({day:d.toISOString().slice(0,10),open:10,low:10,close:11,high:13,volume:1})
}
const base=agentBundle('NVDA',list)
const live={symbol:'NVDA',asOf:stamp,items:[],unique7d:0,status:'missing',sources:[]}
const item=(publisher,title,id)=>({url:'https://example.org/'+id,publisher,title,published_at:'2026-12-23T18:00:00Z'})
const yesterday={record:{status:'ok',retrieved_at:'2026-12-23T21:30:00Z'}}
function saved(){
 return {google_news:{...yesterday,items:[item('Reuters','Nvidia shares rise on stronger revenue',1)]},
 yahoo:{...yesterday,items:[item('Bloomberg','NVDA investors review acquisition terms',2)]}}
}
function record(){
 const news={...supplementNews(live,saved()),mergedAt:stamp}
 return {asOf:stamp,symbol:'NVDA',captured:stamp,evidenceAsOf:stamp,news,
   community:{tradestie:{item:{comments:100,polarity:.9}}},social:{...live,score:null},
   filings:{...live,status:'ready',facts:{assets:{},netIncome:{},operatingCashFlow:{}},filing:{accepted:stamp}}}
}
test('cached metadata requires real channels, publisher families, timestamps and relevance',()=>{
 assert.equal(record().news.status,'ready')
 const x=saved()
 x.yahoo.items[0].publisher='Reuters'
 assert.equal(supplementNews(live,x).status,'partial')
 x.yahoo.items[0].publisher='Bloomberg'
 x.yahoo.items[0].published_at='2026-12-24T01:00:00Z'
 assert.equal(supplementNews(live,x).status,'partial')
 x.yahoo.items[0]=item('Bloomberg','Microsoft shares rise',2)
 assert.equal(supplementNews(live,x).status,'partial')
})
test('scope stays separate, context is never evidence, historical requests are unchanged',()=>{
 const b=connect(base,record(),now)
 const ask=(id)=>roleRequest(b,id)
 assert.deepEqual(ask('market').evidence.map(v=>v.ref),base.evidence.map(v=>v.ref))
 assert.deepEqual(ask('news').evidence.map(v=>v.ref),['E11'])
 assert.deepEqual(ask('fundamentals').evidence.map(v=>v.ref),['E13'])
 assert.deepEqual(ask('social').evidence,[])
 assert.equal(ask('social').contextOnly.tradestie.item.comments,100)
 assert.equal(roleRequest(base,'news').evidence.length,0)
 const audit=roleAudit(b,{market:'bars [E1]',news:'headlines [E11]',social:'direction [E11]',fundamentals:'income [E13]'})
 assert.equal(audit.supported,3)
 assert.equal(audit.decision,'Wait')
 assert.equal(audit.trading_approved,false)
 assert.deepEqual(audit.reviewed.find(v=>v.id==='social').forwarded,[])
})
test('no forward leakage, wrong ticker, rejected stale news or promoted vendor score',()=>{
 assert.throws(()=>connect(base,record(),now-1))
 assert.throws(()=>connect(base,{...record(),symbol:'TSLA'},now))
 const b=connect(base,record(),now+7*3600000)
 assert.deepEqual(b.research.eligible,['fundamentals'])
 assert.ok(b.research.gaps.includes('social'))
})
