import {test} from 'node:test'
import assert from 'node:assert/strict'
import {start,read} from './session.mjs'

const request={run:'resume-test',symbol:'NVDA',question:'What changed?'}
const bars=[{day:'2026-12-23',close:100},{day:'2026-12-24',close:101}]
const fixture=()=>({symbol:'NVDA',basis:'raw',currency:'USD',source:'test',bars,history50:bars,
 dataQuality:{mode:'historical',priceFinal:false,requests:0,asOf:'2026-12-25T00:00:00Z'},
 sources:{prices:{date:bars.at(-1).day,origin:'archive'}}})
function storage(){
 const data=new Map()
 return {
   async get(k){return data.get(k)},
   async put(k,value,{onlyIf}={}){
     const current=data.get(k)
     if(onlyIf?.etagDoesNotMatch==='*'&&current)return null
     if(onlyIf?.etagMatches&&current?.etag!==onlyIf.etagMatches)return null
     const object={etag:value,json:async()=>JSON.parse(value)}
     data.set(k,object)
     return object
   }
 }
}
test('one claimant recovers interrupted collection, stale writer cannot overwrite or block',async t=>{
 t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-12-25T00:00:00Z')})
 const db=storage(), waiting=Promise.withResolvers(), entered=Promise.withResolvers()
 const slow=start(db,request,()=>{entered.resolve();return waiting.promise})
 await entered.promise
 let calls=0
 const retry=()=>start(db,request,()=>{calls++;return fixture()})
 t.mock.timers.tick(59999)
 assert.equal((await retry()).status,'collecting')
 assert.equal(calls,0)
 t.mock.timers.tick(1)
 await assert.rejects(start(db,{...request,question:'Other?'},fixture),/different input/)
 const results=await Promise.allSettled([retry(),retry()])
 assert.equal(results.filter(x=>x.status==='fulfilled').length,1)
 assert.match(results.find(x=>x.status==='rejected').reason.message,/already starting/)
 const winner=await read(db,request.run)
 assert.equal(winner.status,'open')
 waiting.resolve(fixture())
 await assert.rejects(slow,/collection conflict/)
 assert.deepEqual(await retry(),winner)
 assert.equal(calls,1)
})
test('invalid input remains blocked on retry',async()=>{
 const db=storage()
 await assert.rejects(start(db,request,()=>({...fixture(),symbol:'OTHER'})),/NVDA/)
 assert.equal((await start(db,request,()=>assert.fail())).status,'blocked')
})
