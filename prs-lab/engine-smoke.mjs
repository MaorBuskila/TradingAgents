// Offline integration tests using the compiled ORIGINAL engine with optional patches applied.
import assert from "node:assert/strict";
import {pathToFileURL} from "node:url";
import {resolve} from "node:path";
const [root,mode="default"]=process.argv.slice(2);
if (!root) throw Error("Usage: node engine-smoke.mjs <prepared/build directory> [default|review]");
const from=(p)=>import(pathToFileURL(resolve(root,"dist",p)).href);
const {createEngine,dataProviders}=await from("engine/factory.js");
const {CftcClient}=await from("data/cftc/client.js");
const {cftcProvider}=await from("data/cftc/provider.js");
const model={provider:"openai-compatible",model:"host-test",baseURL:"https://host.invalid/v1",thinking:"none",sampling:{plain:{},thinking:{}}};
function transport(tool,args) {
  let calls=0,reply;
  return {
    get calls(){return calls},
    get reply(){return reply},
    async fetch(url,init) {
      assert.equal(String(url),model.baseURL+"/chat/completions");
      calls++;
      const req=JSON.parse(init.body);
      let delta,reason;
      if(calls===1) {
        assert.ok(req.tools.some(t=>t.function.name===tool));
        delta={role:"assistant",tool_calls:[{index:0,id:"call-1",type:"function",function:{name:tool,arguments:JSON.stringify(args)}}]};
        reason="tool_calls";
      } else {
        assert.equal(calls,2);
        const last=req.messages.at(-1);assert.equal(last.role,"tool");reply=last.content;
        delta={role:"assistant",content:"Offline fixture complete."};reason="stop";
      }
      const body=[{delta,finish_reason:null},{delta:{},finish_reason:reason}].map(c=>"data: "+JSON.stringify({id:"call",object:"chat.completion.chunk",created:0,model:model.model,choices:[{index:0,...c}]})+"\n\n").join("")+"data: [DONE]\n\n";
      return new Response(body,{headers:{"content-type":"text/event-stream"}});
    }
  };
}
async function turnOf(engine) {
  const t=engine.ask("Offline fixture only");
  const lines=[];
  for await(const e of t.events) lines.push(e.event);
  assert.equal((await t.outcome).status,"completed");
  return lines;
}
if(mode==="default") {
  const clock=()=>new Date("2026-12-24T10:00:00Z");
  const rows=[["2026-12-15T00:00:00","20","8"],["2026-12-08T00:00:00","16","8"]].map(([date,long,short])=>({report_date_as_yyyy_mm_dd:date,market_and_exchange_names:"E-MINI S&P 500 - CHICAGO MERCANTILE EXCHANGE",lev_money_positions_long:long,lev_money_positions_short:short,open_interest_all:"100"}));
  let network=0;
  const fetchCftc=async input=>{const url=new URL(String(input));assert.equal(url.hostname,"publicreporting.cftc.gov");network++;return Response.json(url.pathname.endsWith("/yw9f-hn96.json")?rows:[])};
  // Provider is present without Tauric key; the four experts remain inaccessible without their other dependencies.
  assert.ok(dataProviders({fetch:fetchCftc}).cftc);
  const t=transport("commitments_of_traders",{topic:"SPY",weeks:26});
  const engine=createEngine({version:"1.0.4",model,fetch:t.fetch,today:clock(),providers:{cftc:cftcProvider(new CftcClient(fetchCftc,clock))},contextWindow:65536});
  assert.equal(engine.offered().agents.length,0);
  const events=await turnOf(engine);
  assert.ok(events.some(e=>e.type==="tool.completed"&&e.evidence&&e.summary.includes("S&P 500")));
  assert.match(t.reply,/CFTC/);
  assert.equal(t.calls,2);
  assert.ok(network>0);
  console.log("PASS CFTC → actual tool catalog → original engine → recorded evidence, no Tauric key (fixture).");
} else if(mode==="review") {
  for(const decision of ["default","approve","reject"]) {
    let reviewed=0;
    const fixture=transport("calc",{expression:"2+2"});
    const hitl=decision==="default"?{}:{hitl:async calls=>{reviewed++;assert.equal(calls[0].name,"calc");return decision==="approve"?{action:"approve"}:{action:"reject",reason:"fixture"}}};
    const engine=createEngine({version:"1.0.4",model,fetch:fixture.fetch,providers:{},contextWindow:65536,...hitl});
    const events=await turnOf(engine);
    const completed=events.some(e=>e.type==="tool.completed"&&e.evidence);
    assert.equal(completed,decision!=="reject");
    assert.equal(reviewed,decision==="default"?0:1);
    assert.equal(events.some(e=>e.type==="hitl.review"),decision!=="default");
    if(decision==="reject") assert.match(fixture.reply,/Not run/);
    console.log("PASS review "+decision);
  }
} else throw Error("unknown mode");
