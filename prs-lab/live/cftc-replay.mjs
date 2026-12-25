// Public sample, projected to the fields used by the SPY cross-check. No network.
import {probeCftc} from "./cftc-probe.mjs";
const sample=[["2026-12-21","129573","491910"],["2026-12-16","278997","452219"]].map(([date,long,short])=>({
  report_date_as_yyyy_mm_dd:date+"T00:00:00.000",market_and_exchange_names:"E-MINI S&P 500 - CHICAGO MERCANTILE EXCHANGE",
  cftc_contract_market_code:"13874A",lev_money_positions_long:long,lev_money_positions_short:short
}));
const r=await probeCftc(process.argv[2]??"upstream-verified-test",{
  now:()=>new Date("2026-12-25T19:00:01.776Z"),transport:async()=>Response.json(sample)
});
console.log(JSON.stringify({mode:"offline-public-sample",...r},null,2));
if(r.status!=="matched-source"||r.net!==-362337||r.changeSincePreviousReport!==-189115) process.exitCode=1;
