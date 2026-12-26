import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {attachSec} from './sec-live.mjs'
import {companyFactsUrl,filingUrl} from './filing.mjs'

const asOf='2027-05-26T00:10:00.000Z'
const first='0001045810-26-000101',accession='0001045810-27-000088'
const period='2027-04-25',date='2027-05-25'
const proof={accession,period,date,url:filingUrl(accession,period),revenue:20,income:-2,retrievedAt:asOf}
function fixture(){
 const bars=['2027-05-24','2027-05-25'].map(day=>({day,close:100}))
 return {symbol:'NVDA',currency:'USD',basis:'raw',source:'Alpaca SIP',bars,history50:bars,priceId:'unchanged',
  sources:{prices:{date,origin:'stored'},sec:{origin:'archive',date:'2026-12-09',period:'2026-10-25',
    url:filingUrl(first,'2026-10-25'),usd_millions:{revenue:10,net_income:3}}},
  limitations:['All non-price sources are archived.'],manifest:'old',
  dataQuality:{asOf,expectedDay:date,requests:0,priceFinal:false,mode:'unconfirmed',errors:{},refreshed:[]}}
}
test('new Company Facts quarter refreshes only SEC and rehashes input',async()=>{
 const metric=val=>({units:{USD:[{start:'2027-01-25',end:period,form:'10-Q',accn:accession,filed:date,val}]}})
 const input=fixture()
 await attachSec(input,{get:async(url,opts)=>{
   assert.equal(url,companyFactsUrl)
   assert.equal(opts.redirect,'error')
   return Response.json({cik:1045810,facts:{'us-gaap':{Revenues:metric(2e7),NetIncomeLoss:metric(-2e6)}}})
 }})
 assert.equal(input.sources.sec.accession,accession)
 assert.equal(input.sources.secArchive.usd_millions.revenue,10)
 assert.equal(input.sources.sec.usd_millions.net_income,-2)
 assert.equal(input.priceId,'unchanged')
 assert.equal(input.dataQuality.priceFinal,false)
 const {manifest,...plain}=input
 assert.equal(manifest,createHash('sha256').update(JSON.stringify(plain)).digest('hex'))
})
test('blocked SEC keeps dated context with one attempt and no claims of freshness',async()=>{
 let calls=0
 const i=await attachSec(fixture(),{get:async()=>{calls++;return new Response(null,{status:403})}})
 assert.equal(calls,1)
 assert.equal(i.dataQuality.errors.sec,'HTTP 403')
 assert.equal(i.sources.sec.origin,'archive')
 assert.deepEqual(i.dataQuality.refreshed,[])
})
test('host observation retains provenance and survives a network failure',async()=>{
 const i=await attachSec(fixture(),{get:assert.fail,proof})
 assert.equal(i.dataQuality.secStatus,'host_checked')
 await attachSec(i,{get:async()=>{throw Error('failed')}})
 assert.equal(i.dataQuality.secStatus,'prior_host')
 assert.equal(i.sources.sec.accession,accession)
 assert.equal(i.dataQuality.requests,2)
})
test('reject stale, malformed, conflicting or foreign proof without mutation',async()=>{
 for(const edit of [{url:'https://example.org'}, {income:NaN},{revenue:0},{period:'2027-02-30'},
    {retrievedAt:'2027-05-26T00:04:00Z'},{retrievedAt:'2027-05-26T00:11:00Z'},
    {date:'2027-05-26'},{symbol:'OTHER'},{accession:first,date:'2026-12-09',period:'2026-10-25',url:filingUrl(first,'2026-10-25')}]){
   const i=fixture()
   await assert.rejects(attachSec(i,{proof:{...proof,...edit}}))
   assert.deepEqual(i,fixture())
 }
})
