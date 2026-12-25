import test from "node:test";
import assert from "node:assert/strict";
import { ratingShuffleTest, digestCanonical, createResumeSignature, assertResumeSignature,
    recordForecast, calibrateReflection } from "./index.mjs";
const cell = (date,ticker,rating,alpha)=>({date,ticker,rating,alpha});
const planted = () => {
  const ratings=["Buy","Overweight","Hold","Hold","Underweight","Sell"];
  const alphas=[0.03,0.02,0.01,0,-0.01,-0.03];
  return Array.from({length:8},(_,d)=>ratings.map((r,i)=>cell("2026-01-"+String(d+1).padStart(2,"0"),"T"+i,r,alphas[i]))).flat();
};
test("directional planted edge is reproducible and distinct from within-date null", () => {
  const rows=planted();
  const r=ratingShuffleTest(rows,{iterations:2000,seed:42});
  assert.equal(r.scope,"within-date"); assert.equal(r.dateControlled,true);
  assert.equal(r.directionalCells,32); assert.equal(r.eligibleCells,48);
  assert.ok(Math.abs(r.observed-0.0225)<1e-14);
  assert.ok(r.observed>r.nullP95); assert.ok(r.pValue<0.01);
  assert.ok(r.pValue>=1/2001);
  assert.deepEqual(r,ratingShuffleTest([...rows].reverse(),{iterations:2000,seed:42}));
});
test("one uniform market date yields exact ties; fallback explicitly flagged", () => {
  const rows=["Buy","Buy","Buy","Sell","Overweight","Underweight"].map((r,i)=>cell("2026-01-05","T"+i,r,0.05));
  const result=ratingShuffleTest(rows,{iterations:300});
  assert.equal(result.scope,"across-date-fallback");
  assert.equal(result.dateControlled,false);
  assert.equal(result.pValue,1); assert.equal(result.nullMedian,result.observed); assert.equal(result.nullP95,result.observed);
});
test("changing uniform market regimes cannot look like within-date selection skill", () => {
  const rows=[
    ...["Buy","Buy","Hold","Sell"].map((r,i)=>cell("2026-02-01","T"+i,r,0.1)),
    ...["Sell","Underweight","Hold","Buy"].map((r,i)=>cell("2026-02-02","T"+i,r,-0.1))
  ];
  const result=ratingShuffleTest(rows,{iterations:300});
  assert.ok(result.observed>0);
  assert.equal(result.scope,"within-date"); assert.equal(result.pValue,1);
});
test("single-ticker across-date fallback explicitly denies date control even with low p", () => {
  const rows=Array.from({length:14},(_,i)=>cell("2026-02-"+String(i+1).padStart(2,"0"),"AAPL",i%2?"Buy":"Sell",i%2?0.04:-0.04));
  const r=ratingShuffleTest(rows,{iterations:500});
  assert.equal(r.dateControlled,false); assert.equal(r.scope,"across-date-fallback");
  assert.match(r.warning,/do not use as evidence/);
});
test("nothing directional is not testable; unknown and missing outcomes are excluded", () => {
  const result=ratingShuffleTest([
    cell("2026-01-01","X","Hold",0.02),
    cell("2026-01-01","Y","WAIT",0.02),
    cell("2026-01-01","Z","Buy",null)
  ]);
  assert.equal(result.status,"not-testable");assert.equal(result.pValue,null);
  assert.deepEqual(result.excluded,{unknownRating:1,missingAlpha:1});
});
test("reject duplicate cells, malformed date and non-finite alpha", () => {
  assert.throws(()=>ratingShuffleTest([cell("2026-01-01","X","Buy",0.01),cell("2026-01-01","x","Sell",0.01)]),/duplicate/i);
  assert.throws(()=>ratingShuffleTest([cell("2026-02-30","X","Buy",0.01)]),/valid date/);
  assert.throws(()=>ratingShuffleTest([cell("2026-01-01","X","Buy",Infinity)]),/finite/);
  assert.throws(()=>ratingShuffleTest(planted(),{iterations:0}),/iterations/);
  assert.throws(()=>ratingShuffleTest(planted(),{seed:-1}),/seed/);
});

const identity = async () => {
  const digest = await digestCanonical({ example:"fixture" });
  return {
    strategyId:"maor-prs-v1", dataAsOf:"2026-01-05", holdingPeriodDays:20, benchmark:"SPY",
    graphDigest:digest,promptDigest:digest,portfolioDigest:digest,marketSnapshotDigest:digest,
    decisionConfigDigest:digest,universeDigest:digest,
    models:[
      {role:"analyst",provider:"provider-a",model:"small-v1",reasoning:"low"},
      {role:"manager",provider:"provider-b",model:"large-v1"}
    ]
  };
};
test("canonical digest is stable across object key order but binds array order and values", async () => {
  assert.equal(await digestCanonical({a:2,z:{b:3,a:[1,2]}}),await digestCanonical({z:{a:[1,2],b:3},a:2}));
  assert.notEqual(await digestCanonical([1,2]),await digestCanonical([2,1]));
  assert.notEqual(await digestCanonical({cash:1}),await digestCanonical({cash:2}));
});
test("reject non-JSON values, credentials, accessors, sparse arrays and cycles", async () => {
  for (const bad of [NaN,Infinity,new Date(),{token:"sentinel"},{x:{api_key:"sentinel"}},[,,2],{x:undefined}])
    await assert.rejects(()=>digestCanonical(bad),TypeError);
  const cycle={};cycle.self=cycle;await assert.rejects(()=>digestCanonical(cycle),/cycles/);
  await assert.rejects(()=>digestCanonical({get x(){throw new Error("getter must not run");}}),/unsupported/);
});
test("resume envelope stable regardless of model role order; stores digest only", async () => {
  const spec=await identity(), signature=await createResumeSignature(spec);
  assert.deepEqual(signature,await createResumeSignature({...spec,models:[...spec.models].reverse()}));
  assert.deepEqual(Object.keys(signature).sort(),["algorithm","signature","version"]);
  assert.match(signature.signature,/^[a-f0-9]{64}$/);
  assert.equal(assertResumeSignature(null,signature,{hasExistingCells:false}).action,"create");
  assert.throws(()=>assertResumeSignature(null,signature),/storage-state flag/);
  assert.equal(assertResumeSignature(signature,signature,{hasExistingCells:true}).action,"resume");
  assert.throws(()=>assertResumeSignature(null,signature,{hasExistingCells:true}),/no verified input signature/);
});
test("every material input drift is rejected", async () => {
  const spec=await identity(), signature=await createResumeSignature(spec);
  const changed=await digestCanonical({example:"different"});
  const changes=[
    {graphDigest:changed},{promptDigest:changed},{portfolioDigest:changed},{marketSnapshotDigest:changed},
    {decisionConfigDigest:changed},{universeDigest:changed},{strategyId:"changed"},
    {holdingPeriodDays:21},{benchmark:"QQQ"},{dataAsOf:"2026-01-06"},
    {models:[{...spec.models[0],model:"small-v2"},spec.models[1]]},
    {models:[{...spec.models[0],reasoning:"high"},spec.models[1]]}
  ];
  for(const change of changes){
    const proposed=await createResumeSignature({...spec,...change});
    assert.notEqual(signature.signature,proposed.signature);
    assert.throws(()=>assertResumeSignature(signature,proposed,{hasExistingCells:true}),/inputs changed/);
  }
});
test("signature refuses fields outside allowlist and duplicate roles", async () => {
  const spec=await identity();
  await assert.rejects(()=>createResumeSignature({...spec,apiKey:"secret"}),/unsupported fields/i);
  await assert.rejects(()=>createResumeSignature({...spec,models:[{...spec.models[0],token:"secret"}]}),/unsafe|unsupported/);
  await assert.rejects(()=>createResumeSignature({...spec,models:[spec.models[0],spec.models[0]]}),/duplicate/i);
  await assert.rejects(()=>createResumeSignature({...spec,promptDigest:"not-a-digest"}),/SHA-256/);
});

const forecast = {ticker:"NVDA",forecastId:"exante-1",decisionDate:"2026-01-05",horizonDays:20,returnBasis:"raw-return",expectedReturn:0.02};
const outcome = {ticker:"NVDA",decisionDate:"2026-01-05",settlementDate:"2026-02-02",horizonDays:20,returnBasis:"raw-return",rawReturn:0.06,alphaReturn:0.03,benchmark:"SPY"};
test("missing expected return differs from pending outcome and zero expectation", () => {
  assert.equal(recordForecast(null),null);
  assert.equal(calibrateReflection({forecast:null,outcome}).status,"missing-forecast");
  assert.equal(calibrateReflection({forecast,outcome:null}).status,"pending-outcome");
  const r=calibrateReflection({forecast:{...forecast,expectedReturn:0},outcome:{...outcome,rawReturn:0.002}});
  assert.equal(r.status,"calibrated");assert.equal(r.denominator,0.01);
  assert.equal(r.rawSignMatched,null);assert.ok(Math.abs(r.surpriseRatio-0.2)<1e-12);
});
test("same raw forecast/outcome produce surprise ratio and separate alpha attribution", () => {
  const saved=recordForecast(forecast);assert.ok(Object.isFrozen(saved));
  const result=calibrateReflection({forecast:saved,outcome,rating:"Buy"});
  assert.ok(Math.abs(result.surpriseRatio-2)<1e-12);
  assert.equal(result.rawSignMatched,true);assert.equal(result.directionalAlphaScore,0.03);
  assert.equal(result.benchmark,"SPY");
  const negative=calibrateReflection({forecast:{...forecast,expectedReturn:-0.02},outcome:{...outcome,rawReturn:-0.03,alphaReturn:-0.01},rating:"Sell"});
  assert.ok(Math.abs(negative.surpriseRatio-0.5)<1e-12);
  assert.equal(negative.directionalAlphaScore,0.01);
});
test("near-zero denominator floor, mismatch protection and no inference", () => {
  const r=calibrateReflection({forecast:{...forecast,expectedReturn:0.00001},outcome:{...outcome,rawReturn:-0.02}});
  assert.equal(r.denominator,0.01);assert.ok(r.surpriseRatio>2&&r.surpriseRatio<2.01);
  assert.equal(r.rawSignMatched,false);
  assert.throws(()=>calibrateReflection({forecast,outcome:{...outcome,horizonDays:21}}),/different evaluated cells/);
  assert.throws(()=>calibrateReflection({forecast,outcome:{...outcome,returnBasis:"alpha"}}),/raw return/);
  assert.throws(()=>calibrateReflection({forecast,outcome:{...outcome,settlementDate:forecast.decisionDate}}),/valid dates/);
  assert.throws(()=>calibrateReflection({forecast,outcome,denominatorFloor:0}),/one percentage point/);
  assert.throws(()=>recordForecast({...forecast,returnBasis:"alpha"}),/raw-return/);
  assert.equal(recordForecast({entryPrice:100,targetPrice:105}),null);
});
