import {read} from './session.mjs'
const index='stage1/discovery/requests'
const valid=run=>typeof run==='string'&&/^job-[a-z0-9-]{1,28}$/.test(run)
async function resolve(db,item){
 return await db.get('stage1/nvda/'+item.run)?read(db,item.run):item
}
export async function lookup(db,run){
 if(!valid(run))return read(db,run)
 const item=(await (await db.get(index))?.json())?.find(x=>x.run===run)
 return item?resolve(db,item):read(db,run)
}
async function active(db,items,first=false){
 const keep=[]
 for(const item of items){
   const state=await resolve(db,item)
   if(['queued','collecting','open'].includes(state.status)){
     if(first)return state
     keep.push(item)
   }
 }
 return first?{status:'empty'}:keep
}
export async function next(db){
 return active(db,await (await db.get(index))?.json()||[],true)
}
export async function enqueue(db,{run,symbol,question}){
 if(!valid(run)||symbol!=='NVDA'||typeof question!=='string'||!question.trim()||question.length>800)throw Error('invalid request')
 for(let i=0;i<4;i++){
   const file=await db.get(index),items=await file?.json()||[]
   const old=items.find(x=>x.run===run)
   if(old||await db.get('stage1/nvda/'+run)){
     const s=await lookup(db,run)
     if(s.question!==question||s.symbol!==symbol)throw Error('different input')
     return s
   }
   const keep=await active(db,items)
   if(keep.length>=16)throw Error('התור מלא')
   const item={run,symbol,question,status:'queued',revision:0,created:new Date().toISOString()}
   if(await db.put(index,JSON.stringify([...keep,item]),{onlyIf:file?{etagMatches:file.etag}:{etagDoesNotMatch:'*'}}))return item
 }
 throw Error('queue busy')
}
