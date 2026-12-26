// Exercise the original server entry, with injected gateway and database bindings.
import {createRequire} from 'node:module'
import {readFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {bindPage} from '../private/bind-page.mjs'
import {openD1} from '../private/d1.mjs'
import {build} from '../../stage4c/build.mjs'
import assert from 'node:assert/strict'
const require=createRequire(import.meta.url)
export async function pageHarness(root,{db,ownerId,key},prefs){
 const component=await build(root,true)
 const source=readFileSync(resolve(root,'app/page.tsx'),'utf8')
 const {code}=await require('esbuild').transform(bindPage(source),{loader:'tsx',jsx:'automatic',format:'cjs'})
 const {renderToStaticMarkup}=require('react-dom/server')
 const env={DB:db,S5_OWNER:ownerId,S5_KEY:Buffer.from(key).toString('base64')}
 let user,watch
 const modules={
  'cloudflare:workers':{env},'./chatgpt-auth':{getChatGPTUser:async()=>user},
  './stage5/d1.mjs':{openD1},'./WatchCenter':component,
  '../lib/market/store.mjs':{readReport:async()=>null},
  '../lib/market/price-review.mjs':{watchForScreen:async()=>watch},
  'react/jsx-runtime':require('react/jsx-runtime')
 }
 const mod={exports:{}}
 new Function('module','exports','require',code)(mod,mod.exports,name=>{assert(Object.hasOwn(modules,name));return modules[name]})
 const {catalog,preferences}=await import(resolve(root,'lib/market/preferences.mjs'))
 const settings=await preferences({prepare:()=>({all:()=>({results:JSON.parse(readFileSync(prefs))})})})
 return async function verify(day,rows,symbols){
   const stocks=catalog.map(a=>{
    const r=rows.find(x=>x.symbol===a.symbol)
    return {...a,...settings[a.symbol],day:r?day:null,verified:false,reason:null,issues:[],
      source:'Alpaca SIP',sourceUrl:null,observedAt:null,details:null,previousDetails:null,
      priceCheck:{state:'single',sources:[],reason:null},series:(r?.bars??[]).map(({day,...b})=>({...b,date:day}))}
   })
   watch={expected:day,checked:null,entries:[],stocks}
   const render=async(query={})=>renderToStaticMarkup(await mod.exports.default({searchParams:Promise.resolve(query)}))
   const links=html=>[...html.matchAll(/data-review="([^"]+)"/g)].map(m=>m[1])
   const baseline=await render()
   assert.deepEqual(links(baseline),[])
   env.S5_MODE='five'
   user={userId:'not-owner',email:'other@example.invalid'}
   assert.equal(await render({owner:ownerId}),baseline)
   user={userId:ownerId,email:'owner@example.invalid'}
   assert.deepEqual(links(await render({day})),[])
   env.S5_MODE='portfolio'
   assert.deepEqual(links(await render()),symbols.slice(0,2))
   env.S5_MODE='five'
   for(const symbol of symbols){
     const html=await render({research:symbol})
     assert.deepEqual(links(html),symbols)
     assert(html.includes('class="st-review"'))
   }
   env.S5_MODE='off'
   assert.equal(await render(),baseline)
 }
}
