import {resolve} from 'node:path'
import {createRequire} from 'node:module'
import assert from 'node:assert/strict'
import {fixture} from '../stage5/private/fixture.mjs'
import {saveSession} from './import.mjs'
async function build(root){
 const result=await require('esbuild').build({entryPoints:[root+'/app/WatchCenter.tsx'],
 bundle:true,write:false,platform:'node',format:'cjs',jsx:'automatic',
 external:['react','react-dom','react/*'],loader:{'.css':'empty'},nodePaths:[rc+'/node_modules']})
 const mod={exports:{}}
 new Function('module','exports','require',result.outputFiles[0].text)(mod,mod.exports,require)
 return mod.exports.default
}
const base=resolve(process.argv[2]),rc=resolve(process.argv[3])
const {loadDaily}=await import(rc+'/lib/release/read.mjs')
const require=createRequire(import.meta.url)
const React=require('react'),{renderToStaticMarkup}=require('react-dom/server')
const original=await build(base),candidate=await build(rc)
const day='2026-12-24',symbols=['AAA','BBB','CCC','DDD','EEE']
const source='https://www.sec.gov/Archives/edgar/data/1/123456789012345678/example.htm'
const snapshot={day,entries:symbols.map((symbol,i)=>({
 day,symbol,role:['בתיק','בתיק','מחוץ לתיק','מחוץ לתיק','מעקב מתחלף'][i],
 close:100,change:1,summary:'synthetic '+symbol,notices:[],sources:[source],
 report:{limitations:[],evidence:[{source,id:'1',label:'test',value:1,unit:'unit'}],
 trace:['delegate','filing'].map(name=>({name,reason:'test'}))}
}))}
const {disk,options,writer}=fixture()
disk.exec("ALTER TABLE portfolio_draft ADD COLUMN edits TEXT DEFAULT 'preserve'")
const draft=()=>disk.prepare('SELECT * FROM portfolio_draft').all()
const before=draft()
const env={DB:options.db,S5_MODE:'five',S5_KEY:Buffer.from(options.key).toString('base64'),S5_OWNER:options.ownerId}
const read=(mode,viewer=options.getChatGPTUser)=>loadDaily({...env,S5_MODE:mode},viewer,day)
assert.equal(await read('five'),null)
await writer.initialize()
const closes=new Map([...symbols,...Array.from({length:45},(_,i)=>'FIX'+i)].map(s=>[s,{day,close:100}]))
const policy={write:true,expected:day,closes}
assert.equal(await saveSession(options,{},assert.fail),'disabled')
let loaded=false
await assert.rejects(saveSession({...options,getChatGPTUser:async()=>null},policy,()=>{loaded=true}))
assert(!loaded)
await assert.rejects(saveSession(options,{...policy,expected:'2026-12-23'},()=>snapshot))
closes.get('AAA').close=101
await assert.rejects(saveSession(options,policy,()=>snapshot))
closes.get('AAA').close=100
for(const status of ['saved','unchanged'])assert.equal(await saveSession(options,policy,()=>snapshot),status)
assert.equal(await read('five',async()=>null),null)
const full=await read('five'),pair=await read('portfolio')
assert.deepEqual(full,snapshot)
assert.equal(pair.entries.length,2)
assert.equal(await read('off',assert.fail),null)
const initial={expected:day,checked:null,entries:[],stocks:[]}
const render=(C,snapshot,props)=>renderToStaticMarkup(React.createElement(C,{today:day,landing:'home',initial,pilot:null,daily:false,snapshot,...props}))
for(const props of [{},{landing:'morning'},{portfolio:true},...symbols.map(initialResearch=>({initialResearch}))]){
 const old=render(original,null,props)
 assert.equal(render(candidate,null,props),old)
 assert.equal(render(candidate,{...full,day:'2000-01-01'},props),old)
 const html=render(candidate,full,props)
 assert.equal((html.match(/data-review=/g)||[]).length,props.portfolio?2:5)
 if(props.initialResearch)assert(html.includes('synthetic '+props.initialResearch)&&html.includes(source))
 assert(!render(candidate,pair,props).includes('data-review="EEE"'))
}
assert.deepEqual(draft(),before)
assert.equal(disk.prepare('SELECT count(*) n FROM stage5_reports').get().n,1)
disk.close()
console.log('Passed: encrypted delivery, ownership, deduplication, draft, 8 routes, 5 SEC links, stale and rollback')
if(process.argv[4]){
 const bundle=await require('esbuild').build({stdin:{resolveDir:rc,loader:'tsx',contents:`
 import {createRoot} from 'react-dom/client'
 import WatchCenter from './app/WatchCenter'
 const root=createRoot(document.getElementById('root'))
 root.render(<WatchCenter today="${day}" landing="home" initial={${JSON.stringify(initial)}} pilot={null} daily={false} snapshot={${JSON.stringify(full)}}/>)
 `},bundle:true,write:false,jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'},loader:{'.css':'empty'}})
 require('node:fs').writeFileSync(process.argv[4],bundle.outputFiles[0].text)
}
