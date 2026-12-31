// Internal host only, never installed in the Site. Input is the validated
// five-report projection from the trusted engine, never an HTTP request.
import {writerD1,openD1} from '../stage5/private/d1.mjs'
import {siteIdentity} from '../stage5/private/identity.mjs'
import assert from 'node:assert/strict'
export async function saveSession(options,policy,load){
 if(policy?.write!==true)return 'disabled'
 const {db,getChatGPTUser,ownerId}=options
 assert(ownerId&&await siteIdentity(getChatGPTUser,db)()===ownerId)
 const {expected,closes}=policy
 assert(closes instanceof Map&&closes.size===50)
 const snapshot=JSON.parse(JSON.stringify(await load()))
 assert(snapshot.day===expected&&snapshot.entries.length===5)
 for(const e of snapshot.entries){
  const bar=closes.get(e.symbol)
  assert(bar?.day===expected&&Number.isFinite(bar.close)&&Math.abs(bar.close-e.close)<0.005)
  const names=new Set(e.report.trace.map(t=>t.name))
  assert(names.has('delegate')&&names.has('filing'))
 }
 const count=await writerD1(options).put(snapshot)
 assert.deepEqual(await openD1(options).read({mode:'five',expected}),snapshot)
 return count?'saved':'unchanged'
}
