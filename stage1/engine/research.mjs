import {lastSession} from '../data/collect.mjs'
import {fromStored500} from '../data/stored500.mjs'
import {attachSec} from '../data/sec-live.mjs'
import {read,start} from './session.mjs'

const index='stage1/discovery/nvda/'
export async function remember(db,state){
 if(state.mode!=='stored500'||!state.input||state.status==='blocked')return
 const key=index+state.input.dataQuality.expectedDay
 for(let n=0;n<3;n++){
   const obj=await db.get(key),old=await obj?.json()
   if(old&&(old.run===state.run||old.created>=state.created))return
   const receipt=await db.put(key,JSON.stringify({run:state.run,created:state.created}),
     {onlyIf:obj?{etagMatches:obj.etag}:{etagDoesNotMatch:'*'}})
   if(receipt)return
 }
 throw Error('snapshot index busy')
}

export async function research(db,{run,question,symbol}){
 if(!/^ask-[a-z0-9-]{1,28}$/.test(run)||symbol!=='NVDA')throw Error('invalid research run')
 const previous=await db.get('stage1/nvda/'+run)
 if(previous){
   const old=await previous.json()
   if(old.question!==question||old.mode!=='research')throw Error('different input')
   if(old.status!=='collecting')return read(db,run)
 }
 const day=lastSession(Date.now())
 const ptr=await (await db.get(index+day))?.json()
 if(!ptr)throw Error('אין עדיין 500 נרות למועד הנדרש. יש להמתין לעדכון נתוני המעבדה.')
 const saved=await read(db,ptr.run)
 if(saved.mode!=='stored500'||saved.input?.history50?.length!==500)throw Error('invalid stored source')
 return start(db,{run,question,symbol,mode:'research'},async()=>{
   const {history50,priceId,sources}=saved.input
   const pages=[0,100,200,300,400].map(offset=>({symbol,priceId,offset,total:500,
     nextOffset:offset===400?null:offset+100,bars:history50.slice(offset,offset+100),
     source:'Alpaca SIP',basis:'raw',currency:'USD',timeframe:'1Day',priceFinal:false,trading_approved:false}))
   const input=await fromStored500(pages)
   if(sources.sec?.origin==='refresh'){
     input.sources.sec={...sources.sec,origin:'archive'}
     input.sources.sec.note='דיווח שמור שנבדק בהרצה קודמת. יש לבדוק את תאריך הדוח.'
   }
   return attachSec(input)
 })
}
