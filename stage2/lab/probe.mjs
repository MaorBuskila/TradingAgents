import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
const {default:worker}=await import(pathToFileURL(process.argv[2]))
const db=new Map()
const env={BUCKET:{get:async k=>db.get(k),put:async(k,data,{onlyIf})=>{
 assert.ok(k.startsWith('stage2/'))
 if(db.has(k)?onlyIf.etagMatches!==db.get(k).etag:onlyIf.etagDoesNotMatch!=='*')return null
 const obj={etag:crypto.randomUUID(),json:async()=>JSON.parse(data)}
 db.set(k,obj)
 return obj
}}}
const request=(path,params)=>worker.fetch(new Request('https://lab.invalid'+path,params),env)
async function mcp(p,action='read'){
 const response=await request('/mcp',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({
  jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'nvda245_research',arguments:{action,choice_json:JSON.stringify({stage2:true,...p})}}
 })})
 const body=await response.json()
 return JSON.parse(body.result.content[0].text)
}
const list=await (await request('/mcp',{method:'POST',body:JSON.stringify({id:2,jsonrpc:'2.0',method:'tools/list'})})).json()
assert.match(list.result.tools[0].description,/Stage 2/)
assert.equal((await mcp({op:'status'})).done,0)
assert.match(await (await request('/')).text(),/NVDA/)
for(const {symbol} of (await mcp({op:'status'})).jobs){
 const op='advance',decisions=[{revision:0,name:'close',reason:'price'}]
 assert.ok((await mcp({op,symbol,decisions})).error)
 assert.equal((await mcp({op,symbol,decisions},'step')).revision,1)
 assert.ok((await mcp({op,symbol,decisions},'step')).error)
 const r=await mcp({op,symbol,decisions:[{revision:1,name:'finish',reason:'test',summary:'Close [e1]'}]},'step')
 assert.equal(r.symbol,symbol,JSON.stringify(r))
}
assert.equal((await mcp({op:'status'})).done,5)
const html=await (await request('/stage2')).text()
assert.equal(html.match(/<article>/g).length,5)
console.log('worker probe passed')
