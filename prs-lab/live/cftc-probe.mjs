import {resolve} from "node:path";
import {pathToFileURL} from "node:url";

// Probe a compiled overlay without reading secrets, writing files, or calling a model.
export async function probeCftc(root,{transport=globalThis.fetch,now=()=>new Date()}={}) {
  const from = name => import(pathToFileURL(resolve(root,"dist/data/cftc",name+".js")).href);
  const [{CftcClient},{cftcProvider}] = await Promise.all([from("client"),from("provider")]);
  const requests=[];
  let raw=[];
  const read=async (input,init)=>{
    const url=new URL(String(input));
    if(url.origin!=="https://publicreporting.cftc.gov" ||
       !/^\/resource\/(yw9f-hn96|kh3c-gbw2|jun7-fc8e)\.json$/.test(url.pathname)) throw Error("Unexpected CFTC target");
    const entry={dataset:url.pathname.split("/").pop().split(".")[0],status:null};
    // This check covers TFF only. Explicitly exclude other report families and broad fallback searches.
    if (entry.dataset!=="yw9f-hn96" || url.searchParams.get("$q")!=="E-MINI S&P 500")
      throw Error("Out of probe scope");
    requests.push(entry);
    try {
      const response=await transport(url,{signal:init.signal,redirect:"error",credentials:"omit"});
      entry.status=response.status;
      if (response.ok) {
        const rows=await response.clone().json();
        raw=rows.filter(r=>r.cftc_contract_market_code==="13874A").slice(0,2);
      }
      return response;
    } catch(e) {
      entry.error=/^[A-Z_]{2,40}$/.test(e?.cause?.code??"")?e.cause.code:"transport_failed";
      throw e;
    }
  };
  const provider=cftcProvider(new CftcClient(read,now));
  const asOf=now().toISOString().slice(0,10);
  const base={provider:provider.name,topic:"SPY",asOf,requests};
  try {
    const result=await provider.capabilities.positioning.commitments("SPY",{weeks:26,asOf},
      {signal:AbortSignal.timeout(20000)});
    const {market,dataset,observedAt,latestReportDate,releaseDate,releaseDateKind,freshness,
      leadSignal,lead,historicalUseAllowed,fallbackFrom,recent}=result;
    const summary={market,dataset,observedAt,latestReportDate,releaseDate,releaseDateKind,freshness,lead,
      historicalUseAllowed,fallbackFrom};
    const values=raw.map(r=>{
      const long=r.lev_money_positions_long, short=r.lev_money_positions_short;
      if(!/^\d+$/.test(long)||!/^\d+$/.test(short)) return null;
      return {date:r.report_date_as_yyyy_mm_dd.slice(0,10),net:Number(long)-Number(short)};
    });
    const [latest,previous]=values;
    if (!latest || !previous || latest.date!==latestReportDate || previous.date>=latest.date ||
        latest.net!==leadSignal?.net || latest.net-previous.net!==leadSignal?.netChange ||
        previous.date!==recent[1]?.reportDate || fallbackFrom!=="SPY" || lead!=="Leveraged Funds" || !/E-MINI S&P 500/i.test(market) ||
        !observedAt?.startsWith(asOf+"T") || historicalUseAllowed!==false || releaseDateKind!=="estimated" ||
        !(latestReportDate<=releaseDate && releaseDate<=asOf) ||
        !Number.isFinite(leadSignal?.net) || !Number.isFinite(leadSignal?.netChange) ||
        recent[0]?.reportDate!==latestReportDate || recent[0]?.net!==leadSignal.net ||
        !requests.some(r=>r.dataset==="yw9f-hn96" && r.status===200))
      return {...base,status:"withheld",summary};
    return {...base,status:"matched-source",summary,contract:"13874A",previousReportDate:previous.date,
      net:latest.net,changeSincePreviousReport:latest.net-previous.net,
      releaseAndFreshnessVerified:false,eligibleForAutomatedDecision:false};
  } catch(error) {
    return {...base,status:"unavailable",reason:error?.kind??"probe_failed"};
  }
}

if(process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  if (process.argv.length!==4 || process.argv[3]!=="--live") {
    console.error("Usage: node prs-lab/live/cftc-probe.mjs <compiled-overlay> --live");
    process.exitCode=2;
  } else {
    const result=await probeCftc(process.argv[2]);
    console.log(JSON.stringify(result,null,2));
    if(result.status!=="matched-source") process.exitCode=1;
  }
}
