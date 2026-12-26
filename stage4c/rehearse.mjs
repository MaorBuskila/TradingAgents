import {DatabaseSync} from 'node:sqlite'
import {readFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {createRequire} from 'node:module'
import {writeFileSync,mkdirSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import assert from 'node:assert/strict'
import {schema,save,read} from './private.mjs'
import {bind} from './bind.mjs'
const require=createRequire(import.meta.url)
const esbuild=require('esbuild')
const React=require('react')
const {renderToString}=require('react-dom/server')
const path=name=>fileURLToPath(new URL(name,import.meta.url))
const sql=new DatabaseSync(':memory:')
sql.exec(schema)
let reads=0
const db={prepare:q=>({bind:(...args)=>({
 first:()=>{reads++;return sql.prepare(q).get(...args)},run:()=>sql.prepare(q).run(...args)
})})}
let bundle
export async function rehearse(root,dev,initial,full,pair){
 const expected=initial.expected
 const owner='fixture-owner'
 // Execute the checkout's auth adapter with synthetic Next request headers.
 const auth=esbuild.transformSync(readFileSync(resolve(root,'app/chatgpt-auth.ts'),'utf8'),{loader:'ts',format:'cjs'})
 function viewer(id,email){
  const mod={exports:{}}
  const headers=new Headers()
  if(id)headers.set('oai-authenticated-user-id',id)
  if(email)headers.set('oai-authenticated-user-email',email)
  new Function('module','exports','require',auth.code)(mod,mod.exports,()=>({headers:async()=>headers}))
  return mod.exports.getChatGPTUser
 }
 const email='test@example.invalid'
 const args={db,expected,owner,mode:'five',getChatGPTUser:viewer(owner,email)}
 await save(db,owner,full)
 await save(db,owner,full)
 assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM private_reviews WHERE session=?').get(expected).n,1)
 await assert.rejects(save(db,owner,pair))
 const before=reads
 for(const patch of [{mode:'off'},{owner:''},{getChatGPTUser:viewer()},{getChatGPTUser:viewer(owner)},
   {getChatGPTUser:viewer(null,email)},{getChatGPTUser:viewer('guest',email)},
   {getChatGPTUser:()=>{throw Error()}}])assert.equal(await read({...args,...patch}),null)
 assert.equal(reads,before)
 assert.equal(await read({...args,owner:'other',getChatGPTUser:viewer('other',email)}),null)
 assert.equal(await read({...args,expected:'2000-01-01'}),null)
 const five=await read(args),two=await read({...args,mode:'portfolio'})
 assert.deepEqual(five,JSON.parse(JSON.stringify(full)))
 assert.deepEqual(two,JSON.parse(JSON.stringify(pair)))
 sql.prepare("UPDATE private_reviews SET payload='{}' WHERE session=?").run(expected)
 assert.equal(await read(args),null)
 await save(db,owner,full)
 const app=resolve(root,'app')
 const source=name=>readFileSync(resolve(app,name),'utf8')
 bundle??=(await esbuild.build({stdin:{contents:bind(source('WatchCenter.tsx'))+`
 import {hydrateRoot} from 'react-dom/client'
 hydrateRoot(document.getElementById('shell'),<WatchCenter {...window.props}/>,{onRecoverableError:()=>window.failed=true})
 `,resolveDir:app,loader:'tsx'},bundle:true,write:false,jsx:'automatic',platform:'browser',minify:true,
 nodePaths:process.env.NODE_PATH.split(':'),define:{'process.env.NODE_ENV':'"production"'},
 loader:{'.css':'empty'},plugins:[{name:'local',setup(b){
  b.onResolve({filter:/^\.\/Preview$/},()=>({path:path('Preview.tsx')}))
  b.onResolve({filter:/^\.\/DailyReview$/},()=>({path:path('../stage4a/DailyReview.tsx')}))
 }}]})).outputFiles[0].text
 const css=['globals','watch','dashboard','research','stock','portfolio','accounts','workspace','strategy-lab','crisis-study'].map(n=>source(n+'.css')).join('\n')
 const cases=[five,two,null].map((snapshot,i)=>{
  const props={today:expected,initial,landing:i===1?'morning':'home',pilot:null,daily:false,snapshot}
  return {props,html:renderToString(React.createElement(dev,props))}
 })
 if(!process.env.QA_ROOT)return
 const dir=resolve(process.env.QA_ROOT,'public')
 mkdirSync(dir,{recursive:true,mode:0o700})
 const write=(name,body)=>writeFileSync(resolve(dir,name),body,{mode:0o600})
 write('bundle.js',bundle)
 write('style.css',css)
 const shell='<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src \'none\';frame-src \'self\';style-src \'self\' \'unsafe-inline\';script-src \'self\' \'unsafe-inline\';connect-src \'none\'">'
 for(const [i,c] of cases.entries()){
  const data=JSON.stringify(c.props).replaceAll('<','\\u003c')
  write(expected+'-'+i+'.html',`<!doctype html><html lang="he" dir="rtl">${shell}<link rel="stylesheet" href="style.css"><body><div id="shell">${c.html}</div><script>window.props=${data}</script><script src="bundle.js"></script></body></html>`)
 }
 days.push(expected)
 write('index.html',`<!doctype html><html lang="en">${shell}<title>Private Dev QA</title>
 <body style="margin:0;background:#eee"><nav>${days.map(day=>[5,2,0].map((n,i)=>`<a target="screen" href="${day}-${i}.html">${day} · ${n}</a>`).join(' | ')).join('<br>')}
 <button onclick="document.querySelector('iframe').width=390">390px</button>
 <button onclick="document.querySelector('iframe').width='100%'">Desktop</button></nav>
 <iframe name="screen" title="Dev" width="100%" height="844" src="${expected}-0.html"></iframe></body></html>`)
}
const days=[]
