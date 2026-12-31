#!/bin/sh
# Apply from the private Dev v27 source root (3d9bbc23). No network or provider calls.
set -eu
python3 - <<'PY'
from pathlib import Path
p=Path('app/review/engine.mjs')
s=p.read_text()
a=s.index(',x_=new gY.Ajv2020')
b=s.index('var Sf=new Map',a)
s=s[:a]+',x_;function providerSchemas(){if(x_)return x_;const validator'+s[a+3:b].replace('x_.addSchema','validator.addSchema')+'return x_=validator}'+s[b:]
assert s.count('x_.compile(')==1
p.write_text(s.replace('x_.compile(','providerSchemas().compile('))
PY
git apply - <<'PATCH'
diff --git a/app/review/page.tsx b/app/review/page.tsx
index 3a81808..7fff27f 100644
--- a/app/review/page.tsx
+++ b/app/review/page.tsx
@@ -11,11 +11,11 @@ export default async function Page(){
  return <main dir="rtl" style={{maxWidth:900,margin:'auto',padding:20,lineHeight:1.6,overflowWrap:'anywhere'}}>
  <a href="/">חזרה לסריקה</a><h1>המחקר שלי · Dev</h1>
  <p>פיילוט יומי · {result.filter((r:any)=>r.live).length} מתוך 5 ימי מסחר נשמרו · מחירי סגירה גולמיים · ללא מסחר</p>
- <nav style={{display:'flex',gap:10,flexWrap:'wrap'}}>{days.map((d:string)=><a key={d} href={'#d'+d} style={{color:'inherit',padding:8,border:'1px solid #798994',borderRadius:10}}>{d} · {result.some((r:any)=>r.day===d)?'נשמר':Date.now()>=Date.parse(d)+36*3600000?'חסר':'ממתין'}</a>)}</nav>
- {result.reverse().map(({day,entries,live,checked,effectiveAt}:any)=><section key={day} id={'d'+day}><h2>{live?'תדריך יומי':'שחזור היסטורי'} · {day}</h2>
+ <nav style={{display:'flex',gap:10,flexWrap:'wrap'}}>{days.map((d:string)=><a key={d} href={'#d'+d} style={{color:'inherit',padding:8,border:'1px solid #798994',borderRadius:10}}>{d} · {result.some((r:any)=>r.live&&r.day===d)?'נשמר':Date.now()>=Date.parse(d)+36*3600000?'חסר':'ממתין'}</a>)}</nav>
+ {result.reverse().map(({day,entries,live,acceptance,checked,effectiveAt}:any)=><section key={(acceptance?'test':'d')+day} id={(acceptance?'test':'d')+day}><h2>{acceptance?'בדיקת קבלה · אינה נספרת בפיילוט':live?'תדריך יומי':'שחזור היסטורי'} · {day}</h2>
  <p>{entries.length} דוחות מתוך 50 מניות · התיק עודכן ב־{effectiveAt.slice(0,10)} {live&&' · נבדק ב־'+entries[0].notices[0].message}</p>
  {checked&&<p>בדיקת הסנכרון עברה · שחזור מבודד שאינו נספר בפיילוט</p>}
- {(live||checked)&&<ul>{entries.map((e:any)=><li key={e.symbol}><bdi>{e.symbol}</bdi> · {e.summary}</li>)}</ul>}
+ {(live||checked||acceptance)&&<ul>{entries.map((e:any)=><li key={e.symbol}><bdi>{e.symbol}</bdi> · {e.summary}</li>)}</ul>}
  {entries.map((e:any)=><details key={e.symbol} style={{padding:14,border:'1px solid #798994',borderRadius:12,marginBottom:10}}>
  <summary style={{cursor:'pointer'}}><bdi>{e.symbol}</bdi> · {e.role} · <bdi>{e.change.toFixed(2)}%</bdi></summary>
  <p>{e.summary}</p><a href={e.sources[0]} rel="noreferrer" target="_blank">דיווח החברה ב־SEC</a>
diff --git a/app/review/pilot.mjs b/app/review/pilot.mjs
index 92b0f88..d9775d8 100644
--- a/app/review/pilot.mjs
+++ b/app/review/pilot.mjs
@@ -4,7 +4,7 @@ import {openD1,writerD1} from './d1.mjs'
 import {siteIdentity} from './identity.mjs'
 import {rank,select} from './rank.mjs'
 
-import {replayDay,syncCheck} from './replay.mjs'
+import {acceptance,acceptanceDay,replayDay,syncCheck} from './replay.mjs'
 import {days} from './days.mjs'
 
 export const pilotTools=['inspect_dev_session','complete_dev_session'].map((name,i)=>({
@@ -54,12 +54,14 @@ export async function pilot(env,headers,args,commit,now=Date.now()){
   return {day,mode:input.mode,token:fingerprint,scanned:rows.length,bars:rows[0].bars.length,matches,...result,
    live:completed.filter(d=>days.includes(d)).length,path:'/review#d'+day,credits:0}
  }
+ const test=input.mode==='acceptance'&&day===acceptanceDay
+ guard(test||input.mode===undefined,'invalid_job')
  guard(days.includes(day)&&now>=Date.parse(day+'T21:00:00Z')&&now<Date.parse(day)+36*3600000,'outside_session')
- if(completed.includes(day))return {day,status:'already_complete',completed}
+ if(!test&&completed.includes(day))return {day,status:'already_complete',completed}
  guard(Array.isArray(holdings)&&holdings.every(s=>/^[A-Z]{1,6}$/.test(s))&&Date.parse(effectiveAt)<=Date.parse(readAt)&&
   Date.parse(readAt)>=Date.parse(day+'T21:00:00Z')&&Date.parse(readAt)<=now+60000&&now-Date.parse(readAt)<7200000,'invalid_portfolio')
  const {rows,picks}=await panel(await snapshot(db,now),day,holdings,last)
- const identity=await digest([day,rows.map(r=>r.priceId),holdings,effectiveAt,readAt,picks.map(p=>p.symbol)])
+ const identity=await digest([test?'acceptance':'daily',day,rows.map(r=>r.priceId),holdings,effectiveAt,readAt,picks.map(p=>p.symbol)])
  guard((!commit&&!token)||token===identity,'changed_panel')
  const entries=[],pending={}
  for(const [i,p] of picks.entries()){
@@ -78,8 +80,11 @@ export async function pilot(env,headers,args,commit,now=Date.now()){
  }
  if(!commit)return {day,token:identity,picks,pending,ready:entries.length}
  guard(entries.length===5,'incomplete_research')
- const count=await writerD1(options).put({day,entries})
- const saved=await reader.read({expected:day,mode:'five'})
+ const target=test?acceptance(options):options
+ const writer=writerD1(target)
+ if(test)await writer.initialize()
+ const count=await writer.put({day,entries})
+ const saved=await openD1(target).read({expected:day,mode:'five'})
  guard(JSON.stringify(saved)===JSON.stringify({day,entries}),'readback_failed')
- return {day,status:count?'saved':'already_complete',reports:5,scanned:50,credits:0,path:'/review'}
+ return {day,mode:test?'acceptance':'daily',status:count?'saved':'already_complete',reports:5,scanned:50,credits:0,path:'/review'}
 }
diff --git a/app/review/replay.mjs b/app/review/replay.mjs
index 5a91257..39c3dc0 100644
--- a/app/review/replay.mjs
+++ b/app/review/replay.mjs
@@ -22,3 +22,9 @@ export async function syncCheck(opts,original,commit){
  if(commit&&!view)throw Error('readback_failed')
  return {written:count,visible:!!view,reports:view?.entries.length??0,links:view?.entries.filter(e=>e.sources.length===1).length??0}
 }
+
+export const acceptanceDay='2026-12-29'
+export function acceptance(opts){
+ const db={prepare:sql=>opts.db.prepare(sql.replaceAll('stage5_reports','dev_acceptance_1229'))}
+ return {...opts,db}
+}
diff --git a/app/review/review.mjs b/app/review/review.mjs
index c40e75a..809601e 100644
--- a/app/review/review.mjs
+++ b/app/review/review.mjs
@@ -1,3 +1,4 @@
+import {acceptance,acceptanceDay} from './replay.mjs'
 import {replayView} from './replay.mjs'
 import {days} from './days.mjs'
 import {openD1,writerD1} from './d1.mjs'
@@ -40,5 +41,9 @@ export async function review(env,getChatGPTUser,sealed){
   const item=await reader.read({expected:day,mode:'five'})
   if(item)results.push({day,live:true,effectiveAt:item.entries[0].notices[1].message,entries:item.entries.slice(0,mode==='five'?5:2)})
  }
+ const isolated=acceptance(options)
+ await writerD1(isolated).initialize()
+ const check=await openD1(isolated).read({expected:acceptanceDay,mode:'five'})
+ if(check)results.push({day:acceptanceDay,acceptance:true,effectiveAt:check.entries[0].notices[1].message,entries:check.entries.slice(0,mode==='five'?5:2)})
  return results
 }
diff --git a/lib/alpaca/mcp.mjs b/lib/alpaca/mcp.mjs
index 6c51843..088a48d 100644
--- a/lib/alpaca/mcp.mjs
+++ b/lib/alpaca/mcp.mjs
@@ -152,7 +152,7 @@ export async function handleMcp(request,env) {
   const {symbol,role,prior,priceId} = params.arguments ?? {}
   const run = params.name === check
   try {
-    if(pilotTools.some(t=>t.name===params.name)){try{return output(id,await pilot(env,request.headers,params.arguments??{},params.name===pilotTools[1].name))}catch(e){return output(id,{error:["access_denied","outside_session","stale_panel","portfolio_coverage","invalid_portfolio","invalid_job","incomplete_research","changed_panel","readback_failed","missing or unknown citations","invalid delegation","stale or invalid choice"].includes(e.message)?e.message:"validation_failed"})}}
+    if(pilotTools.some(t=>t.name===params.name)){try{return output(id,await pilot(env,request.headers,params.arguments??{},params.name===pilotTools[1].name))}catch(e){return output(id,{error:["CIK","SEC URL","filing dates","comparative values","OHLCV","window","limitations","unused decisions","SEC arithmetic","access_denied","outside_session","stale_panel","portfolio_coverage","invalid_portfolio","invalid_job","incomplete_research","changed_panel","readback_failed","missing or unknown citations","invalid delegation","stale or invalid choice"].includes(e.message)?e.message:e.name==="EvalError"?"engine_codegen_blocked":"validation_failed"})}}
     // A scheduled call never forwards the RPC body to the clock or transport.
     if(params.name===tauric32&&params.arguments?.reconcile===true)return output(id,await reconcile(env))
     if(params.name===tauric32)return output(id,await coverage32(env,async s=>{const bars=await windowBars(env,s);return {bars,indicators:agentBundle(s,bars).indicators}}))
diff --git a/tests/pilot.test.mjs b/tests/pilot.test.mjs
index 56c7313..95d9920 100644
--- a/tests/pilot.test.mjs
+++ b/tests/pilot.test.mjs
@@ -5,7 +5,7 @@ import {DatabaseSync} from 'node:sqlite'
 import assert from 'node:assert/strict'
 import test from 'node:test'
 test('Dev session atomic publication, identity, evidence, replay and freshness',async t=>{
- const day='2026-12-28',readAt='2026-12-29T04:00:00Z'
+ const day='2026-12-29',readAt='2026-12-30T04:00:00Z'
  t.mock.timers.enable({apis:['Date'],now:Date.parse(readAt)})
  const db=new DatabaseSync(':memory:')
  db.exec("CREATE TABLE portfolio_draft(id TEXT,user_id TEXT);INSERT INTO portfolio_draft VALUES('primary','owner'); CREATE TABLE stage5_reports(user_id TEXT,day TEXT,nonce BLOB,payload BLOB,PRIMARY KEY(user_id,day))")
@@ -13,7 +13,7 @@ test('Dev session atomic publication, identity, evidence, replay and freshness',
  const bars=[]
  for(let d=Date.parse('2026-12-23');bars.length<500;d-=86400000)if(![0,6].includes(new Date(d).getUTCDay()))bars.unshift(bar(new Date(d).toISOString().slice(0,10)))
  const history=SYMBOLS.map(symbol=>({symbol,bars:JSON.stringify(bars)}))
- const samples=['2026-12-24',day].map(day=>{
+ const samples=['2026-12-24','2026-12-28',day].map(day=>{
   const phase='late',started=new Date(windowOf(day,phase).start).toISOString()
   return {day,phase,payload:JSON.stringify([{started,captured:started,requests:1,bars:Object.fromEntries(SYMBOLS.map(s=>[s,bar(day)]))}])}
  })
@@ -37,6 +37,16 @@ test('Dev session atomic publication, identity, evidence, replay and freshness',
   assert.equal(c.evidence.length,3)
   input.jobs[s].decisions.push({name:'delegate',agent:'risk',task:'Check for material risks',report:'Review [e1][e2][e3]',reason:'review evidence'},{name:'finish',summary:'Research [e1][e2][e3][e4]',reason:'done'})
  }
+ input.mode='acceptance'
+ await assert.rejects(run(true),/changed_panel/)
+ const dailyToken=input.token
+ delete input.token
+ input.token=(await run()).token
+ assert.equal((await run(true)).mode,'acceptance')
+ assert.equal((await run(true)).status,'already_complete')
+ assert.equal(db.prepare('select count(*) n from stage5_reports').get().n,0)
+ delete input.mode
+ input.token=dailyToken
  assert.equal((await run(true)).status,'saved')
  assert.equal((await run(true)).status,'already_complete')
  assert.equal(db.prepare('select count(*) n from stage5_reports').get().n,1)
PATCH
node --disallow-code-generation-from-strings --test tests/pilot.test.mjs tests/mcp.test.mjs
