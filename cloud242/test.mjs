import app from './index.mjs'
import assert from 'node:assert/strict'
import test from 'node:test'
const saved=new Map()
const env={BUCKET:{async get(k){return saved.has(k)?{json:async()=>JSON.parse(saved.get(k))}:null},async put(k,v,opts){assert.equal(opts.onlyIf.etagDoesNotMatch,'*');if(saved.has(k))return null;saved.set(k,v);return {}}}}
async function call(step,metric){
 const request=new Request('https://test.invalid/mcp',{method:'POST',body:JSON.stringify({id:1,jsonrpc:'2.0',method:'tools/call',params:{name:'nvda242_probe',arguments:{step,metric}}})})
 const {result}=await (await app.fetch(request,env)).json()
 if(result.isError)return null
 return JSON.parse(result.content[0].text)
}
for(const metric of ['return','volume'])test(metric,async()=>{
 assert.equal((await call('read',metric)).status,'empty')
 const first=await call('measure',metric)
 assert.equal(first.status,'completed')
 assert.equal(first.evidence,1)
 assert.equal(first.cached,false)
 for(const step of ['read','measure'])assert.deepEqual(await call(step,metric),{...first,cached:true})
 console.log(first.answer)
})
test('reject other metrics',async()=>assert.equal(await call('measure','invalid'),null))
