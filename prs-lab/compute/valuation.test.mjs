import { test } from "node:test";
import assert from "node:assert/strict";
import {valuationSnapshot} from "./valuation.mjs";

function input(overrides = {}) {
  return {
    asOf: "2024-05-15",
    prices: [{ date: "2024-05-15", close: 117.71, basis: "split-adjusted",
      adjustedThrough: "2024-06-30", currency: "USD", source: "fixture adjusted daily close" }],
    shareFacts: [{ coverDate: "2024-04-26", filedDate: "2024-04-26",
      shares: 2_462_000_000, source: "fixture filing" }],
    splits: [{date:"2024-06-07",ratio:10,source:"fixture split"}],
    splitCoverage: {from:"2024-04-26",through:"2024-06-30",source:"fixture complete split history"},
    ...overrides,
  };
}
test("pre-split adjusted close is reconstructed, and future split is not applied to shares", () => {
  const r=valuationSnapshot(input());
  assert.equal(r.status,"ok");
  assert.equal(r.asTradedClose,1177.1);
  assert.equal(r.shares,2_462_000_000);
  assert.ok(Math.abs(r.marketCap-2_898_020_200_000)<1e-3);
  assert.equal(r.provenance.shareSplitFactor,1);
  assert.equal(r.provenance.priceSplitFactor,10);
  assert.equal(r.enterpriseValue,null);
});
test("split between cover and price scales shares but not as-traded close", () => {
  const r=valuationSnapshot(input({asOf:"2024-06-14",
    prices:[{date:"2024-06-13",close:131.88,basis:"as-traded",currency:"USD",source:"price"}],
    shareFacts:[{coverDate:"2024-05-17",filedDate:"2024-05-22",shares:2_470_000_000,source:"count"}]}));
  assert.equal(r.status,"ok"); assert.equal(r.shares,24_700_000_000); assert.equal(r.asTradedClose,131.88);
  assert.ok(Math.abs(r.marketCap-3_257_436_000_000)<1);
});
test("split on cover date excluded from share factor",()=>{
  const r=valuationSnapshot(input({asOf:"2024-06-10",
    prices:[{date:"2024-06-10",close:121.79,basis:"as-traded",currency:"USD",source:"price"}],
    shareFacts:[{coverDate:"2024-06-07",filedDate:"2024-06-10",shares:24_620_000_000,source:"count"}]}));
  assert.equal(r.status,"ok"); assert.equal(r.shares,24_620_000_000); assert.equal(r.provenance.shareSplitFactor,1);
});
test("future filings and quotes are excluded",()=>{
 const v=input();v.prices.push({...v.prices[0],date:"2024-06-01",close:99});
 v.shareFacts.push({...v.shareFacts[0],coverDate:"2024-05-05",filedDate:"2024-05-20",shares:1});
 const r=valuationSnapshot(v); assert.equal(r.status,"ok");assert.equal(r.shares,2_462_000_000);
 assert.equal(r.provenance.price.date,"2024-05-15");
});
test("stale price and stale share count return no market cap",()=>{
 const v=input();
 assert.equal(valuationSnapshot({...v,asOf:"2025-01-01"}).reason,"stale_price");
 assert.equal(valuationSnapshot({...v,shareFacts:[{...v.shareFacts[0],coverDate:"2023-10-01"}]}).reason,"stale_shares");
});
test("missing or insufficient split coverage withheld even with no events",()=>{
 const v=input();
 assert.equal(valuationSnapshot({...v,splits:[],splitCoverage:undefined}).reason,"incomplete_split_coverage");
 assert.equal(valuationSnapshot({...v,splitCoverage:{...v.splitCoverage,through:"2024-06-15"}}).reason,"incomplete_split_coverage");
});
test("reverse splits work with fractional ratio",()=>{
 const v=input();v.splits[0].ratio=.1;
 const r=valuationSnapshot(v);assert.equal(r.status,"ok");
 assert.ok(Math.abs(r.asTradedClose-11.771)<1e-10);
});
test("price dates after asOf cannot be used and future filings withheld",()=>{
 const v=input();assert.equal(valuationSnapshot({...v,asOf:"2024-05-14"}).reason,"price_not_available_as_of");
 assert.equal(valuationSnapshot({...v,shareFacts:[{...v.shareFacts[0],filedDate:"2024-05-16"}]}).reason,"shares_not_available_as_of");
});
test("duplicate split dates fail closed",()=>{
 const v=input(); assert.equal(valuationSnapshot({...v,splits:[v.splits[0],{...v.splits[0]}]}).reason,"ambiguous_split_date");
});
test("cannot price against dividend-adjusted or invalid OHLC input",()=>{
 const v=input();assert.equal(valuationSnapshot({...v,prices:[{...v.prices[0],basis:"total-return"}]}).reason,"invalid_price_fact");
 assert.equal(valuationSnapshot({...v,prices:[{...v.prices[0],close:NaN}]}).reason,"invalid_price_fact");
});
test("conflicting filings with equal dates are withheld",()=>{
 const v=input();assert.equal(valuationSnapshot({...v,shareFacts:[...v.shareFacts,{...v.shareFacts[0],shares:1}]}).reason,"ambiguous_share_fact");
});
test("split on close date is not applied again to a split adjusted close",()=>{
 const v=input();v.splits[0].date=v.prices[0].date;
 const r=valuationSnapshot(v);assert.equal(r.status,"ok");assert.equal(r.asTradedClose,117.71);assert.equal(r.provenance.shareSplitFactor,10);
});
test("invalid calendar date rejected",()=>{
 assert.equal(valuationSnapshot(input({asOf:"2024-02-30"})).reason,"invalid_input");
});
