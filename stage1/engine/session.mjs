import {validateInput,validateTransition} from '../integration/gate.mjs'
import {confirm} from './confirm.mjs'
import {advance,allowed,specialists} from '../../cloud245/engine/advance.mjs'
import {project} from './contract.mjs'
import {collect} from '../data/collect.mjs'
const prefix='stage1/nvda/', limit=18
const ensure=(ok,msg)=>{if(!ok)throw Error(msg)}
const key=run=>{ensure(typeof run==='string'&&/^[a-z0-9-]{3,32}$/.test(run),'bad run');return prefix+run}
const clean=(x,n=320)=>typeof x==='string'&&x.trim()&&x.length<=n
const json=x=>JSON.stringify(x)
const now=()=>new Date().toISOString()
const visible=({checkpoint,rows,receipts,pending,...s})=>({...s,available:allowed.filter(x=>['calc','returns_risk','delegate'].includes(x)),specialists,busy:!!pending,evidence_count:rows?.length??0})
const hash=async x=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(json(x)))),n=>n.toString(16).padStart(2,'0')).join('')
const lockOpts=f=>({onlyIf:f?{etagMatches:f.etag}:{etagDoesNotMatch:'*'}})
export async function read(db,run){
 if(run==null)run=(await (await db.get(prefix+'_latest'))?.json())?.run
 ensure(run,'no runs')
 const file=await db.get(key(run))
 ensure(file,'run not found')
 const s=await file.json()
 ensure(s.run===run,'wrong run')
 return visible(s)
}
export async function start(db,p,collector=collect){
 const {run,symbol,question}=p, path=key(run)
 ensure(symbol==='NVDA'&&clean(question,800),'NVDA and a research question required')
 const old=await db.get(path)
 const previous=old?await old.json():null
 const t=Date.now()
 if(old){
   ensure(previous?.run===run&&previous.question===question&&previous.symbol===symbol,'different input')
   if(p.mode==='stored500')ensure(previous.mode===p.mode&&previous.storedPriceId===p.storedPriceId,'different stored snapshot')
   if(previous.status!=='collecting')return visible(previous)
   const since=Date.parse(previous.collectionStartedAt??previous.created)
   ensure(Number.isFinite(since)&&previous.revision===0&&!previous.input&&!previous.input_id,'invalid collection')
   if(t-since<60000)return visible(previous)
   ensure(!previous.requiresWeb||p.web,'host proof required')
 }
 // Renew only an expired initial reservation. Changing the timestamp changes
 // the object ETag so a late collector cannot publish or block the new run.
 const initial={run,symbol,question,...(['metrics','research'].includes(p.mode)?{mode:p.mode}:{}),
  ...(p.mode==='stored500'?{mode:p.mode,storedPriceId:p.storedPriceId}:{}),revision:0,status:'collecting',created:previous?.created??now(),history:[],attempts:0,
  collectionStartedAt:new Date(t).toISOString(),requiresWeb:!!p.web,
  receipts:[],budget:{max_attempts:limit,provider_credits:0,ai_credits:0},elapsed_ms:0}
 const lock=await db.put(path,json(initial),lockOpts(old))
 ensure(lock,'already starting')
 try{
  const input=await collector({extended:!p.web})
  if(p.web){
   confirm(input,p.web)
   delete input.manifest
   input.priceId=await hash(input.history50)
   input.manifest=await hash(input)
  }
  validateInput(input)
  ensure(input.symbol===symbol&&input.bars.every(b=>!b.symbol||b.symbol===symbol),'mixed symbols')
  ensure(Number.isSafeInteger(input.dataQuality.requests)&&input.dataQuality.requests>=0&&input.dataQuality.requests<=9,'request count')
  const s={...initial,status:'open',input,input_id:await hash({input,question}),elapsed_ms:Date.now()-t}
  ensure(await db.put(path,json(s),lockOpts(lock)),'collection conflict')
  await db.put(prefix+'_latest',json({run}))
  return visible(s)
 }catch(e){
  await db.put(path,json({...initial,status:'blocked',error:'unverified input'}),lockOpts(lock))
  throw e
 }
}
function sourceKeys(input,names){
 ensure(Array.isArray(names)&&names.length&&names.length<=6&&names.every(x=>typeof x==='string'&&Object.hasOwn(input.sources,x)),'unknown sources')
 return names
}
function refs(s,text){
 const ids=[...new Set(Array.from(text.matchAll(/\[(e\d+)\]/g),m=>m[1]))]
 ensure(ids.length&&ids.every(id=>s.rows?.some(row=>row.id===id)),'unsupported citation')
 return ids
}
function action(s,p){
 const {input,assignment}=s
 const actor=assignment?.agent??'manager'
 ensure(actor===p.actor&&clean(p.reason),'actor or purpose mismatch')
 const c=p.choice
 ensure(c&&typeof c==='object'&&!Object.hasOwn(c,'report'),'no prewritten handoff')
 if(c.name==='delegate'){
  ensure(!assignment&&specialists.includes(c.agent)&&clean(c.task,500),'invalid delegation')
  return {assign:{agent:c.agent,task:c.task,sources:sourceKeys(input,c.sources),start:s.revision}}
 }
 if(c.name==='submit'){
  ensure(assignment&&clean(c.text,1900),'missing assignment')
  const evidence=refs(s,c.text)
  ensure(s.history.some(x=>x.actor===actor&&x.revision>assignment.start&&evidence.includes(x.answer.match(/^\[(e\d+)\]/)?.[1])),'specialist must cite its own calculation')
  const context=json(assignment.sources.map(k=>input.sources[k])).slice(0,3250)
  return {name:'delegate',args:{agent:actor,task:assignment.task+'\n'+context,evidence},sources:assignment.sources,report:c.text}
 }
 if(!c.name){
  ensure(!assignment&&clean(c.text,3600),'invalid synthesis')
  refs(s,c.text)
  return {text:c.text}
 }
 if(c.name==='returns_risk'){
  const n=c.window
  ensure(Number.isInteger(n)&&n>=2&&n<=input.history50.length,'invalid lookback')
  const bars=input.history50.slice(-n)
  return {name:c.name,args:{series:[{label:'NVDA raw',dates:bars.map(b=>b.day),values:bars.map(b=>b.close)}]}}
 }
 ensure(c.name==='calc'&&clean(c.args?.expression,220)&&json(c.args).length<1400,'unsupported operation')
 return {name:'calc',args:c.args,sources:sourceKeys(input,c.sources)}
}
export async function step(db,p){
 const path=key(p.run), f=await db.get(path)
 ensure(f,'missing run')
 const s=await f.json()
 const sig=await hash([p.revision,p.actor,p.reason,p.choice])
 if(s.receipts.includes(sig))return {...visible(s),cached:true}
 ensure(s.status==='open'&&s.revision===p.revision,'revision conflict')
 const choice=action(s,p), t=Date.now()
 ensure(!s.pending||(s.pending.sig===sig&&t-s.pending.t>60000),'pending')
 const reserve=choice.assign?3:choice.name&&s.assignment&&choice.name!=='delegate'?2:choice.name?1:0
 ensure(s.attempts+reserve<limit,'attempt cap')
 const busy={...s,pending:{t,sig},attempts:s.attempts+1}
 const lock=await db.put(path,json(busy),lockOpts(f))
 ensure(lock,'busy')
 try{
  const revision=s.revision+1
  const next={...busy,revision,receipts:[...s.receipts,sig]}
  delete next.pending
  if(choice.assign)next.assignment=choice.assign
  else{
   const result=await advance(s.checkpoint?s:null,s.checkpoint?'Continue from recorded evidence.':s.question+'\n'+json({symbol:s.symbol,sources:s.input.sources,quality:s.input.dataQuality}),choice)
   const turn={revision,actor:p.actor,choice,delegation:result.delegation??null,reason:p.reason,answer:result.answer,created:now()}
   Object.assign(next,{checkpoint:result.checkpoint,rows:result.rows,history:[...s.history,turn]})
   if(choice.name==='delegate')delete next.assignment
   if(!choice.name)next.status='completed'
  }
  next.elapsed_ms+=Date.now()-t
  if(next.status==='completed')next.envelope=project(next)
  validateTransition(s,next)
  ensure(await db.put(path,json(next),lockOpts(lock)),'lost reservation')
  return visible(next)
 }catch(e){
  const failed={...s,attempts:busy.attempts,elapsed_ms:s.elapsed_ms+Date.now()-t}
  delete failed.pending
  await db.put(path,json(failed),lockOpts(lock))
  throw e
 }
}
export function compact(s){
 if(!s.input)return s
 const {history50,...input}=s.input
 return {...s,input:{...input,window:history50.length,recent:history50.slice(-10).map(b=>[b.day,b.close])},
  history:s.history.map(({actor,answer,reason,created,delegation,revision})=>({actor,answer,reason,created,delegation,revision})),
  envelope:s.envelope?.decision}
}
