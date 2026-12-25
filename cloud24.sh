#!/usr/bin/env bash
# Run after npm run build, from upstream root. Requires Node 24, esbuild, workerd >= 2026-05-15.
set -euo pipefail
workerd_bin="$(command -v "${WORKERD:-workerd}")"
esbuild_bin="$(command -v "${ESBUILD:-esbuild}")"
root="$PWD"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
cp src/compute/{series,valuation,risk}.ts src/data/request-scope.ts "$tmp/"
cd "$tmp"
node -e 'const fs=require("fs");for(let f of fs.readdirSync(".").filter(x=>x.endsWith(".ts")))fs.writeFileSync(f.replace(".ts",".js"),require("module").stripTypeScriptTypes(fs.readFileSync(f,"utf8")))'
cat > test.capnp <<'EOF'
using Workerd = import "/workerd/workerd.capnp";
const config :Workerd.Config = (services = [(name = "probe", worker = (
compatibilityDate = "2026-05-15",
compatibilityFlags = ["nodejs_compat"],
modules = [(name = "probe.js", esModule = embed "probe.js"),(name = "series.js", esModule = embed "series.js"),(name = "risk.js", esModule = embed "risk.js"),(name = "valuation.js", esModule = embed "valuation.js"),(name = "request-scope.js", esModule = embed "request-scope.js")]
))]);
EOF
cat > probe.js <<'EOF'
import { waccOf, dcfOf } from './valuation.js'
import { riskOf } from './risk.js'
import { withinTurn, oncePerTurn } from './request-scope.js'
import * as fs from 'node:fs/promises'
export default {async test(){
 const w=waccOf({risk_free_pct:4,beta:1,equity_risk_premium_pct:6,cost_of_debt_pct:5,tax_rate_pct:20,equity_value:80,debt_value:20})
 const d=dcfOf({flows:[100,100],terminal_growth_pct:0,discount_pct:10,net_debt:0,shares:10})
 const r=riskOf({label:"synthetic",dates:["2026-01-05","2026-01-06","2026-01-07","2026-01-08"],values:[100,120,90,108],perYear:252})
 let n=0; const read=()=>oncePerTurn("k",async()=>++n,()=>true,new AbortController().signal)
 await withinTurn(()=>Promise.all([read(),read()]));await withinTurn(read)
 console.log(JSON.stringify({w:w.wacc_pct,d:d.per_share,r:r.max_drawdown,n}))
 if(w.wacc_pct!==8.8 || d.per_share!==100 || r.max_drawdown.depth_pct!==-25 || n!==2)throw Error("Upstream Worker probe failed")
 try{await fs.mkdir('/home/demo/.tauric',{recursive:true}); console.log("mkdir succeeded")}catch(e){console.log("mkdir",e.code)}
}}
EOF
"$workerd_bin" test test.capnp
cat > engine.capnp <<'EOF'
using Workerd = import "/workerd/workerd.capnp";
const config :Workerd.Config = (services = [(name = "engine", worker = (
compatibilityDate = "2026-05-15",
compatibilityFlags = ["nodejs_compat"],
modules = [(name="bundle.js", esModule = embed "bundle.js")]
))]);
EOF
cat > engine.js <<'EOF'
import { Engine } from './dist/engine/engine.js'
import { ToolRegistry } from './dist/tools/registry.js'
export default { async test(){
 const client={model:'local-fixture',async *stream(){yield {type:"text",text:"WORKER_OK"};yield {type:"finish",reason:"stop",usage:{inputTokens:2,outputTokens:2}}}}
 const e=new Engine({client,registry:new ToolRegistry(),main:{name:'main',system:'Probe',tools:[],caps:{steps:2}},version:'1.0.4'})
 for(const prompt of ["test","again"]){
   const turn=e.ask(prompt)
   const out=await turn.outcome
   console.log(turn.id,out.status,out.answer,out.error)
   if(out.answer!=='WORKER_OK')throw Error("Engine test failed")
 }
}}
EOF
(cd "$root"; "$esbuild_bin" --bundle --platform=browser --format=esm --external:node:* --outfile="$tmp/bundle.js" <"$tmp/engine.js")
"$workerd_bin" test engine.capnp
