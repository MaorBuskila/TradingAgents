import {pathToFileURL} from 'node:url'
import assert from 'node:assert/strict'
const worker=(await import(pathToFileURL(process.argv[2]))).default
const data=new Map()
const env={BUCKET:{get:async key=>data.get(key),put:async(key,body,{onlyIf:o})=>{
 if(o.etagMatches?data.get(key)?.etag!==o.etagMatches:data.has(key))return null
 data.set(key,{etag:crypto.randomUUID(),json:async()=>JSON.parse(body)})
 return true
}}}
const call=async (op,symbol,decisions,custom=false)=>{
 const args={action:decisions?'step':'read',choice_json:JSON.stringify({stage3:true,op,symbol,decisions,custom})}
 const res=await worker.fetch(new Request('https://example.org/mcp',{method:'POST',body:JSON.stringify({id:1,method:'tools/call',params:{name:'nvda245_research',arguments:args}})}),env)
 return JSON.parse((await res.json()).result.content[0].text)
}
const jobs=await call('status')
console.log(jobs.length,await call('read','MA'))
assert.equal(jobs.length,5)
for(const {symbol} of jobs){
 const decisions=[{name:'yoy',revision:0,reason:'Compare two reported quarters'}]
 const first=await call('advance',symbol,decisions)
 assert.equal(first.revision,1,JSON.stringify(first))
 assert((await call('advance',symbol,decisions)).error)
 assert((await call('advance',symbol,[{name:'finish',revision:1,summary:'bad [e2]',reason:'Check citations'}])).error)
 const done=await call('advance',symbol,[{name:'delegate',revision:1,reason:'Check caveats',agent:'risk',task:'Assess revenue quality',report:'Growth alone cannot establish profit quality [e1]'},
 {name:'finish',revision:2,reason:'Include counterargument',summary:'Revenue growth [e1] needs margin context [e2]'}])
 assert.equal(done.engine,'createEngine',JSON.stringify(done))
}
const api=await (await worker.fetch(new Request('https://example.org/stage3/api'),env)).json()
assert.equal(api.coverage.length,50)
assert.equal(Object.keys(api.history).length,5)
console.log('Worker replay passed')
