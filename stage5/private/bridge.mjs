// Run the actual v21 identity adapter against synthetic Next headers and local SQL.
import {createRequire} from 'node:module'
import {readFileSync} from 'node:fs'
import {resolve} from 'node:path'
import assert from 'node:assert/strict'
import {fixture} from './fixture.mjs'
import {readiness} from './readiness.mjs'
import {openD1} from './d1.mjs'
const require=createRequire(import.meta.url)
const {renderToStaticMarkup}=require('react-dom/server')
const React=require('react')

export async function bridge(root,dev,initial,full){
 const {options,disk,writer}=fixture()
 try{
  const code=require('esbuild').transformSync(readFileSync(resolve(root,'app/chatgpt-auth.ts'),'utf8'),{loader:'ts',format:'cjs'}).code
  const mod={exports:{}}, headers=new Headers()
  new Function('module','exports','require',code)(mod,mod.exports,()=>({headers:async()=>headers}))
  const {getChatGPTUser}=mod.exports
  const env={S5_MODE:'five',DB:options.db,S5_OWNER:options.ownerId,S5_KEY:btoa(String.fromCharCode(...options.key))}
  const expected=initial.expected
  const probe=()=>readiness({env,getChatGPTUser,expected})
  const reader=openD1({...options,getChatGPTUser})
  const read=()=>reader.read({expected,mode:env.S5_MODE})
  assert.equal(await probe(),'identity')
  headers.set('oai-authenticated-user-email','fixture@example.invalid')
  headers.set('oai-authenticated-user-id',options.ownerId)
  assert.equal(await probe(),'unavailable:stage5_reports')
  await writer.initialize()
  assert.equal(await writer.put(full),1)
  assert.equal(await writer.put(full),0)
  disk.exec('PRAGMA query_only=ON')
  assert.equal(await probe(),'readable')
  const snapshot=await read()
  assert.deepEqual(snapshot,JSON.parse(JSON.stringify(full)))
  for(const {symbol,sources} of snapshot.entries){
    const html=renderToStaticMarkup(React.createElement(dev,{initial,snapshot,today:expected,landing:'home',
      pilot:null,daily:false,initialResearch:symbol}))
    assert(html.includes('class="st-review"')&&html.includes('href="'+sources[0]+'"'))
  }
  env.S5_MODE='portfolio'
  assert.deepEqual((await read()).entries,snapshot.entries.slice(0,2))
  headers.set('oai-authenticated-user-id','guest')
  assert.equal(await probe(),'identity')
  assert.equal(await read(),null)
  headers.set('oai-authenticated-user-id',options.ownerId)
  env.S5_MODE='off'
  assert.equal(await read(),null)
  console.log(expected,'encrypted bridge passed')
 }finally{disk.close()}
}
