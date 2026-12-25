import test from "node:test";
import assert from "node:assert/strict";
import {probeCftc} from "./cftc-probe.mjs";
const root=process.env.PRS_OVERLAY??"upstream-verified-test";
const row=(date,long,short,code="13874A")=>({
  report_date_as_yyyy_mm_dd:date+"T00:00:00.000",market_and_exchange_names:"E-MINI S&P 500 - CHICAGO MERCANTILE EXCHANGE",
  cftc_contract_market_code:code,lev_money_positions_long:long,lev_money_positions_short:short
});
const rows=[row("2026-12-21","14","18"),row("2026-12-16","22","14")];
function run(input,status=200){
  return probeCftc(root,{now:()=>new Date("2026-12-25T15:00:00Z"),transport:async()=>Response.json(input,{status})});
}
test("TFF matches raw counts by contract and report, without asserting freshness",async()=>{
  const r=await run(rows);
  assert.equal(r.status,"matched-source");assert.equal(r.net,-4);assert.equal(r.changeSincePreviousReport,-12);
  assert.equal(r.eligibleForAutomatedDecision,false);assert.equal(r.requests.length,1);
});
test("a similarly named but different contract is withheld",async()=>{
  const r=await run(rows.map(row=>({...row,cftc_contract_market_code:"13874U"})));
  assert.equal(r.status,"withheld");
});
test("if a future observation is dropped by the provider, withhold",async()=>{
  const r=await run([row("2026-12-28","99","4"),...rows]);
  assert.equal(r.status,"withheld");
});
test("transport failure cannot qualify as a matching source",async()=>{
  const r=await run([],429);assert.equal(r.status,"unavailable");assert.equal(r.requests[0].status,429);
});
