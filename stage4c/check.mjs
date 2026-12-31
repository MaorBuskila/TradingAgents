import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {readFileSync,readdirSync} from 'node:fs'
import {resolve} from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {build} from './build.mjs'
import {project} from './gate.mjs'
import {windowAt} from '../stage4b/continuity/session.mjs'
const require=createRequire(import.meta.url)
const React=require('react')
const {renderToStaticMarkup}=require('react-dom/server')
const [root,settings,prices,run]=process.argv.slice(2)
const json=p=>JSON.parse(readFileSync(p,'utf8'))
const {preferences,catalog}=await import(resolve(root,'lib/market/preferences.mjs'))
const prefs=await preferences({prepare:()=>({all:()=>({results:json(settings)})})})
const db=new DatabaseSync(resolve(run,'historical.sqlite'),{readOnly:true})
const all=readdirSync(prices).filter(f=>f.endsWith('.json')).map(f=>json(resolve(prices,f)))
const [original,dev]=await Promise.all([build(root,false),build(root,true)])
let previous=[]
const last=new Map()
const days=db.prepare("SELECT DISTINCT session FROM jobs ORDER BY session").all()
assert(days.length>=3)
for(const {session:day} of days){
 const {account,filings,cutoff}=json(resolve(run,day+'.json'))
 const rows=windowAt(all,day)
 const reports=db.prepare("SELECT result FROM jobs WHERE session=? AND state='done' ORDER BY slot").all(day).map(r=>JSON.parse(r.result))
 const input={rows,reports,account,filings,cutoff,previous,last}
 let reads=0
 const args={owner:true,mode:'five',expected:day,load:()=>{reads++;return input}}
 for(const patch of [{owner:false},{owner:undefined},{mode:'off'},{mode:'all'}])assert.equal(project({...args,...patch}),null)
 assert.equal(reads,0)
 const full=project(args),pair=project({...args,mode:'portfolio'})
 assert.equal(full?.entries.length,5)
 assert.deepEqual(pair.entries,full.entries.slice(0,2))
 for(const e of full.entries){
   assert.equal(e.notices.some(n=>n.message.startsWith('דוח חדש')),previous.length>0&&!previous.some(p=>p.symbol===e.symbol))
   assert.equal(e.sources[0],filings[e.symbol].fact.url)
 }
 for(const patch of [{reports:reports.slice(1)},{filings:{}},{reports:[reports[1],...reports.slice(1)]},
  {reports:reports.map(r=>({...r,day:'2000-01-01'}))},{account:{...account,holdings:[]}},{account:{...account,effectiveAt:'2099-01-01'}}])
   assert.equal(project({...args,load:()=>({...input,...patch})}),null)
 assert.equal(project({...args,load:()=>{throw Error()}}),null)
 const stocks=catalog.map(a=>{
   const row=rows.find(r=>r.symbol===a.symbol)
   return {...a,...prefs[a.symbol],day:row?day:null,verified:false,reason:null,issues:[],source:'Alpaca SIP',
     sourceUrl:null,observedAt:null,details:null,previousDetails:null,priceCheck:{state:'single',sources:[],reason:null},
     series:(row?.bars??[]).map(({day,...bar})=>({...bar,date:day}))}
 })
 const initial={expected:day,checked:null,entries:[],stocks}
 if(process.argv.includes("--encrypted"))await (await import("../stage5/private/bridge.mjs")).bridge(root,dev,initial,full)
 const render=(C,snapshot,extra={})=>renderToStaticMarkup(React.createElement(C,{today:day,landing:'home',initial,pilot:null,daily:false,snapshot,...extra}))
 const links=html=>[...html.matchAll(/data-review="([^"]+)"/g)].map(m=>m[1])
 const symbols=full.entries.map(e=>e.symbol)
 for(const props of [{},{landing:'morning'},{portfolio:true},...symbols.map(initialResearch=>({initialResearch}))]){
   const baseline=render(original,null,props)
   assert(render(dev,null,props)===baseline,'rollback')
   assert(render(dev,{...full,day:'2000-01-01'},props)===baseline,'stale')
   assert.deepEqual(links(render(dev,pair,props)),props.initialResearch&&!symbols.slice(0,2).includes(props.initialResearch)?[]:symbols.slice(0,2))
   const html=render(dev,full,props)
   assert.deepEqual(links(html),props.portfolio?symbols.slice(0,2):symbols)
   if(props.initialResearch){
     const current=full.entries.find(e=>e.symbol===props.initialResearch)
     assert(html.includes('class="st-review"')&&html.includes('href="'+current.sources[0]+'"'))
     assert(!html.includes('המניה אינה ברשימת המעקב'))
   }
 }
 const target=stocks.find(s=>s.watched&&symbols.includes(s.symbol))
 assert(target)
 for(const change of [s=>s.priceCheck.state='conflict',s=>s.series.at(-1).close++,s=>s.day=null]){
   const copy=structuredClone(initial)
   change(copy.stocks.find(s=>s.symbol===target.symbol))
   assert.deepEqual(links(render(dev,full,{initial:copy})),symbols.filter(s=>s!==target.symbol))
 }
 console.log(day,'passed',symbols.filter(s=>!stocks.some(a=>a.watched&&a.symbol===s)).length,'standalone')
 for(const s of symbols)last.set(s,day)
 previous=reports
}
db.close()
