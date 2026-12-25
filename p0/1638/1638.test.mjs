// #1638 Python decision fields are absent in v1.0.4. Test the analogous analyst-price boundary.
// Build upstream first (npm run build). Run from repo root with Node 24 and Git.
// The temporary tool uses the real built dependencies and an offline Profiles fixture.
import assert from "node:assert/strict";
import {test, after} from "node:test";
import {execFileSync} from "node:child_process";
import {copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {fileURLToPath,pathToFileURL} from "node:url";
import {createRequire,stripTypeScriptTypes} from "node:module";

const root=resolve("upstream");
const built=pathToFileURL(join(root,"dist/tools/company.js"));
const {Memory}=await import(pathToFileURL(join(root,"dist/engine/memory.js")));
const scratch=mkdtempSync(join(tmpdir(),"estimates-"));
after(()=>rmSync(scratch,{recursive:true,force:true}));
mkdirSync(join(scratch,"src/tools"),{recursive:true});
const file=join(scratch,"src/tools/company.ts");
copyFileSync(join(root,"src/tools/company.ts"),file);
const patch=fileURLToPath(new URL("1638.patch",import.meta.url));
function apply(reverse=false){
  execFileSync("git",["apply",...(reverse?["--reverse"]:[]),patch],{cwd:scratch});
}
async function load(){
  const js=stripTypeScriptTypes(readFileSync(file,"utf8")).replace(/from "([^"]+)"/g,
    (_,spec)=>'from "' + (spec.startsWith(".") ? new URL(spec,built) :
      pathToFileURL(createRequire(built).resolve(spec))) + '"');
  return (await import("data:text/javascript;base64,"+Buffer.from(js).toString("base64"))).estimatesTool;
}
if(readFileSync(file,"utf8").includes("non-finite price omitted")) apply(true);
const original=await load();
apply();
const fixed=await load();
const overflow=JSON.parse("1e999");
const valid={target_low_price:12,target_high_price:23,target_mean_price:16,target_median_price:15,recommendation:"hold"};
async function run(factory,data){
  const sourced=data=>({data,source:"fixture",notes:[],after:[]});
  const tool=factory({analyst:async()=>sourced(data),calendar:async()=>sourced({earnings:"pending"})});
  const {payload}=await tool.run(tool.input.parse({symbol:"TEST"}),{});
  return tool.output.parse(payload);
}
test("record_decision strips legacy optional prices",()=>{
  const memory=new Memory(scratch,{clock:()=>new Date("2026-01-01")});
  const record=memory.turnTools({}).tools.find(t=>t.name==="record_decision");
  const decision={instrument:"TEST",rating:"Hold",horizon:"12 months",thesis:"A synthetic test decision."};
  assert.deepEqual(record.input.parse({...decision,entry_price:overflow,stop_loss:NaN,price_target:-Infinity}),decision);
});
test("baseline retains overflow before serialization",async()=>{
  assert.equal((await run(original,{target_high_price:overflow})).analyst.target_high_price,Infinity);
});
for(const key of Object.keys(valid).filter(k=>k.startsWith("target_"))){
  test(key+" drops only non-finite prices and flags omission",async()=>{
    for(const bad of [NaN,overflow,-Infinity]){
      const input=Object.freeze({...valid,[key]:bad});
      const result=await run(fixed,input);
      const expected={...valid};
      delete expected[key];
      assert.deepEqual(result.analyst,expected);
      assert.deepEqual(result.unavailable,["analyst."+key+": non-finite price omitted"]);
      assert.equal(result.calendar.earnings,"pending");
    }
  });
}
test("finite, missing and null prices are unchanged",async()=>{
  for (const data of [valid,{}, {target_low_price:0,target_mean_price:null}]){
    assert.deepEqual(await run(fixed,data),await run(original,data));
  }
});
