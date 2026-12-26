// Test-only projection into an ephemeral, private preview. Never deploy.
import {execFileSync} from 'node:child_process'
import {createRequire} from 'node:module'
import {fileURLToPath} from 'node:url'
import {readFileSync,writeFileSync,mkdtempSync,copyFileSync,rmSync,readdirSync,mkdirSync,symlinkSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {tmpdir} from 'node:os'
import {fixture} from '../private/fixture.mjs'
import {pageHarness} from './page.mjs'
import assert from 'node:assert/strict'
import {project} from '../../stage4c/gate.mjs'
import {loadPanel} from '../data.mjs'
import {readSession} from '../engine.mjs'
const [root,prices,ledger,out]=process.argv.slice(2).map(x=>resolve(x))
const temp=mkdtempSync(join(tmpdir(),'s5-study-'))
const local=name=>fileURLToPath(new URL(name,import.meta.url))
const {disk:db,options:config,writer:write,reader:store}=fixture()
try{
 const checkPage=await pageHarness(process.env.SITE_ROOT,config,process.env.WATCH_SETTINGS)
 await write.initialize()
 const patch=local('../worker/combined.patch')
 mkdirSync(join(temp,'app'))
 mkdirSync(join(temp,'lib/alpaca'),{recursive:true})
 copyFileSync(join(root,'lib/alpaca/adapter.mjs'),join(temp,'lib/alpaca/adapter.mjs'))
 for(const [,path,sha] of readFileSync(patch,'utf8').matchAll(/^diff --git a\/(app\/[\w.]+) b\/\1\nindex ([a-f0-9]{40})/gm)){
   copyFileSync(join(root,path),join(temp,path))
   assert.equal(execFileSync('git',['hash-object',path],{cwd:temp,encoding:'utf8'}).trim(),sha)
 }
 execFileSync('git',['apply','--include=app/*',patch],{cwd:temp})
 symlinkSync(join(root,'node_modules'),join(temp,'node_modules'),'dir')
 copyFileSync(local('StudyPreview.tsx'),join(temp,'StudyPreview.tsx'))
 const build=createRequire(join(temp,'app.cjs'))('esbuild').build
 await build({absWorkingDir:temp,entryPoints:['StudyPreview.tsx'],bundle:true,platform:'browser',jsx:'automatic',minify:true,outfile:join(out,'study.js')})
 const days=readdirSync(ledger).filter(d=>/^\d{4}-\d\d-\d\d$/.test(d)).sort()
 assert(days.length>=3)
 const last=new Map(),pages=[]
 let previous=[]
 for(const day of days){
  const rows=loadPanel(prices,day)
  const reports=readSession(ledger,rows,day).reports.map(r=>r.report)
  const source=JSON.parse(readFileSync(join(ledger,day+'.json')))
  const snapshot=project({owner:true,expected:day,mode:'five',load:()=>({...source,rows,reports,last,previous})})
  assert.equal(snapshot.entries.length,5)
  await write.put(snapshot)
  const payload=await store.read({expected:day,mode:'five'})
  assert.deepEqual(payload,JSON.parse(JSON.stringify(snapshot)))
  assert.equal((await store.read({expected:day,mode:'portfolio'})).entries.length,2)
  assert.equal(await store.read({expected:day}),null)
  await checkPage(day,rows,payload.entries.map(e=>e.symbol))
  payload.series=payload.entries.map(({symbol})=>({symbol,bars:rows.find(r=>r.symbol===symbol).bars.map(({day,open,high,low,close,volume})=>({day,open,high,low,close,volume}))}))
  const file=day+'-study.html'
  pages.push(file)
  writeFileSync(join(out,file),'<!doctype html><html lang="he" dir="rtl"><meta charset=utf-8><meta name="viewport" content="width=device-width,initial-scale=1"><link rel=stylesheet href="study.css"><style>*{box-sizing:border-box}body{font:16px system-ui;margin:0;color:#182d43}main{max-width:1040px;margin:auto;padding:12px;overflow-wrap:anywhere}h1{font-size:1.25rem}nav{display:flex;gap:4px;flex-wrap:wrap}nav button{min-height:44px;flex:auto}nav button[aria-pressed=true]{background:#194c54;color:white}</style><div id=app></div><script type="application/json" id="payload">'+JSON.stringify(payload).replaceAll('<','\\u003c')+'</script><script src="study.js"></script>',{mode:0o600})
  previous=reports
  for(const r of reports)last.set(r.symbol,day)
 }
 writeFileSync(join(out,'dashboard.html'),readFileSync(local('dashboard.html'),'utf8').replace('/*DATES*/[]',JSON.stringify(pages)))
 console.log('Verified projected days:',days.length)
} finally {db.close();rmSync(temp,{recursive:true,force:true})}
