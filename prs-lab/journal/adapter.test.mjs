import test from 'node:test';
import assert from 'node:assert/strict';
import {inspectJournal} from './adapter.mjs';
const paper={trading_approved:false,gate:'Wait'};
const row={...paper,day:'2026-01-05',completedAt:'2026-01-05T22:00:00Z',symbol:'TEST',rating:'Buy',outcomes:{5:{
 status:'ok',entryDay:'2026-01-06',exitDay:'2026-01-12',feeBps:5,grossPct:5,netPct:4.895052473763118,
 benchmarkPct:{SPY:2},excess:{SPY:2.895052473763118}}}};
const forecast={decisionDate:row.day,ticker:'TEST',horizonDays:5,returnBasis:'raw-return',forecastId:'prior',expectedReturn:0.04,recordedAt:row.completedAt};
const inspect=(r,options={})=>inspectJournal({...paper,ledger:{entries:[r]}},{horizon:5,asOf:Date.parse('2026-01-20'),...options});
test('MCP aggregate does not use technical replay as model observations',()=>{
 for(const decisions of [0,1]){
  const r=inspectJournal({...paper,report:{portfolio:{}},quiet:1,excluded:0,decisions,summary:[{horizon:20,count:decisions}]});
  assert.equal(r.significance.pValue,null);
  assert.equal(r.significance.reason,decisions?'row-data-required':'no-decisions');
 }
});
test('Net alpha and gross forecast use decimal units, date control is unavailable',()=>{
 const x=inspect(row,{forecasts:[forecast]});
 assert.ok(Math.abs(x.significance.observed-0.02895052473763118)<1e-10);
 assert.equal(x.significance.dateControlled,false);
 assert.ok(Math.abs(x.calibration.meanSurpriseRatio-0.25)<1e-10);
});
test('Missing benchmark or numeric forecast yields no estimate',()=>{
 const x=inspect(row,{benchmark:'QQQ'});
 assert.equal(x.significance.pValue,null);assert.equal(x.missingAlpha,1);
 assert.equal(x.calibration.meanSurpriseRatio,null);assert.equal(x.missingForecast,1);
});
test('Pending and invalid remain distinct',()=>{
 for(const status of ['pending','invalid']){
   const x=inspect({...row,outcomes:{5:{status}}});
   assert.equal(x[status],1);assert.equal(x.settled,0);
 }
});
test('Reject retroactive or duplicate forecasts',()=>{
 assert.throws(()=>inspect(row,{forecasts:[{...forecast,recordedAt:'2026-01-05T23:00:00Z'}]}));
 assert.throws(()=>inspect(row,{forecasts:[forecast,forecast]}));
});
test('Reject late entry, invalid gate, missing horizon and unverified excess',()=>{
 for(const bad of [{completedAt:'2026-01-06T15:00:00Z'},{gate:'Buy'},{trading_approved:true},{outcomes:{}},
 {outcomes:{5:{...row.outcomes[5],excess:{SPY:12}}}}])assert.throws(()=>inspect({...row,...bad}));
});
test('Reject repeated dates and missing source payload',()=>{
 assert.throws(()=>inspectJournal({...paper,ledger:{entries:[row,row]}},{horizon:5}));
 assert.throws(()=>inspectJournal({}));
});
