import {isIsoDate,ratingDirection,ratingShuffleTest,recordForecast,calibrateReflection} from '../evaluation/index.mjs';

const validCount = x => Number.isSafeInteger(x) && x>=0;
const utc = t => typeof t==='string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/.test(t)
  && isIsoDate(t.slice(0,10)) && Number.isFinite(Date.parse(t));
const ny = new Intl.DateTimeFormat("en-US",{timeZone:"America/New_York",hour:"2-digit",hourCycle:"h23"});
function opening(day){
  const noon=Date.parse(day)+12*3600000;
  return noon+(9.5-Number(ny.format(noon)))*3600000;
}
const unavailable = reason => ({status:"not-testable",reason,pValue:null});

// Consume the raw decoded MCP JSON or authenticated v23.20 performanceReport.
// Forecast inputs must come from a separately frozen ex-ante archive.
export function inspectJournal(payload,{horizon=20,benchmark="SPY",forecasts=[],asOf=Date.now()}={}){
  if(![5,20,60].includes(horizon)||!["SPY","QQQ"].includes(benchmark)||!Number.isFinite(asOf))
    throw Error("Unsupported evaluation window");
  if(payload?.trading_approved!==false) throw Error("Missing paper-only marker");
  const meta={horizon,benchmark,trading_approved:false};
  if(!payload.ledger){
    if(!Array.isArray(payload.summary)||![payload.decisions,payload.quiet,payload.excluded].every(validCount))
      throw Error("Unrecognized journal response");
    const summary=payload.summary.find(x=>x?.horizon===horizon);
    if(!validCount(summary?.count)||summary.count>payload.decisions) throw Error("Invalid aggregate counts");
    return {...meta,source:"mcp-aggregate",decisions:payload.decisions,quiet:payload.quiet,
      excluded:payload.excluded,settled:summary.count,benchmarkError:Boolean(payload.benchmarkError),
      significance:unavailable(payload.decisions?"row-data-required":"no-decisions"),
      calibration:{status:"row-data-required"}};
  }
  const rows=payload.ledger.entries;
  if(payload.gate!=="Wait"||!Array.isArray(rows)||rows.length>252||!Array.isArray(forecasts))
    throw Error("Invalid v23.20 paper ledger");
  const byKey=new Map(), seen=new Set(), ids=new Set();
  for(const f of forecasts){
    const forecast=recordForecast(f);
    if(!forecast||!utc(f.recordedAt)||ids.has(forecast.forecastId)) throw Error("Invalid forecast archive");
    ids.add(forecast.forecastId);
    const key=JSON.stringify([forecast.decisionDate,forecast.ticker,forecast.horizonDays]);
    if(byKey.has(key))throw Error("Ambiguous forecast");
    byKey.set(key,{forecast,recordedAt:Date.parse(f.recordedAt)});
  }
  const counts={pending:0,invalid:0,settled:0,missingAlpha:0,missingForecast:0};
  const cells=[], ratios=[];
  for(const row of rows){
    const {day,symbol,rating,completedAt}=row;
    const completed=Date.parse(completedAt);
    if(row.gate!=="Wait"||row.trading_approved!==false||!isIsoDate(day)||seen.has(day)||
      typeof symbol!=="string"||!symbol.trim()||ratingDirection(rating)===undefined||
      !utc(completedAt)||completed<Date.parse(day)||completed>asOf) throw Error("Invalid or duplicate decision");
    seen.add(day);
    const out=row.outcomes?.[horizon];
    if(out?.status==="pending"||out?.status==="invalid"){counts[out.status]++;continue;}
    if(out?.status!=="ok"||!isIsoDate(out.entryDay)||!isIsoDate(out.exitDay)||out.entryDay<=day||
      opening(out.entryDay)<=completed||out.exitDay<=out.entryDay||opening(out.exitDay)>asOf||
      !Number.isFinite(out.grossPct)||!Number.isFinite(out.netPct)||out.feeBps!==5)
      throw Error("Unverified outcome");
    counts.settled++;
    const excess=out.excess?.[benchmark], bench=out.benchmarkPct?.[benchmark];
    let alpha;
    if(payload.benchmarkError||excess==null||bench==null)counts.missingAlpha++;
    else {
      if(!Number.isFinite(bench)||!Number.isFinite(excess)||Math.abs(out.netPct-bench-excess)>1e-7)
        throw Error("Excess return mismatch");
      alpha=excess/100;
      cells.push({date:day,ticker:symbol,rating,alpha});
    }
    const f=byKey.get(JSON.stringify([day,symbol.toUpperCase(),horizon]));
    if(!f){counts.missingForecast++;continue;}
    if(f.recordedAt>completed||f.recordedAt<Date.parse(day)) throw Error("Forecast outside decision interval");
    const result=calibrateReflection({forecast:f.forecast,rating,outcome:{ticker:symbol,
      decisionDate:day,settlementDate:out.exitDay,horizonDays:horizon,returnBasis:"raw-return",
      rawReturn:out.grossPct/100,alphaReturn:alpha,benchmark}});
    ratios.push(result.surpriseRatio);
  }
  const significance=ratingShuffleTest(cells);
  // v23.20 selects at most one name per date. A same-date control is impossible.
  return {...meta,source:"performance20-ledger",decisions:rows.length,...counts,
    significance,withinDateControl:false,
    calibration:{count:ratios.length,meanSurpriseRatio:ratios.length?ratios.reduce((a,b)=>a+b,0)/ratios.length:null}};
}
