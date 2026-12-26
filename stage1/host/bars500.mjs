import {drive} from './drive.mjs'

const check=(ok,why)=>{if(!ok)throw Error(why)}
const validId=id=>typeof id==='string'&&/^[0-9a-f]{64}$/.test(id)
function decode(reply){
  check(!reply?.isError&&reply?.content?.length===1&&reply.content[0]?.type==='text','MCP read failed')
  return JSON.parse(reply.content[0].text)
}

// Bind getBars only to TradingAgents Dev get_stored_alpaca_bars.
// The private worker independently validates the hash, calendar and cutoff.
export async function readPages500(getBars,signal){
  const pages=[]
  let priceId,previous=''
  for(let offset=0;offset<500;offset+=100){
    signal?.throwIfAborted()
    const p=decode(await getBars({symbol:'NVDA',offset,...(offset?{priceId}:{})}))
    priceId??=p.priceId
    check(validId(priceId)&&priceId===p.priceId,'changed Alpaca snapshot')
    const nextOffset=offset===400?null:offset+100
    check(p.offset===offset&&p.total===500&&p.nextOffset===nextOffset&&
      Array.isArray(p.bars)&&p.bars.length===100,'invalid Alpaca page')
    const meta={symbol:'NVDA',source:'Alpaca SIP',basis:'raw',currency:'USD',timeframe:'1Day',
      priceFinal:false,trading_approved:false}
    check(Object.entries(meta).every(([k,v])=>p[k]===v),'unexpected Alpaca metadata')
    const bars=p.bars.map(({day,open,high,low,close,volume})=>{
      check(typeof day==='string'&&/^\d{4}-\d\d-\d\d$/.test(day)&&day>previous&&
        Number.isFinite(Date.parse(day))&&new Date(day).toISOString().slice(0,10)===day&&
        [open,high,low,close].every(x=>Number.isFinite(x)&&x>0&&x>=low&&x<=high)&&
        Number.isSafeInteger(volume)&&volume>0,'invalid Alpaca bar')
      previous=day
      return {day,open,high,low,close,volume}
    })
    pages.push({...meta,priceId,offset,total:500,nextOffset,bars})
  }
  const bytes=new TextEncoder().encode(JSON.stringify(['NVDA','sip','raw',pages.flatMap(p=>p.bars)]))
  const hash=await crypto.subtle.digest('SHA-256',bytes)
  check(Array.from(new Uint8Array(hash),v=>v.toString(16).padStart(2,'0')).join('')===priceId,'Alpaca digest mismatch')
  return pages
}

export async function research500({run,question,getBars,call,secProof,refreshSec=false,...callbacks}){
  const queued=typeof run==='string'&&/^job-[a-z0-9-]{1,28}$/.test(run)
  check(typeof run==='string'&&(queued||/^bars-[a-z0-9-]{1,27}$/.test(run))&&typeof question==='string'&&
    question.trim()&&question.length<=800,'invalid bars request')
  let priceId
  function verify(s){
    check(s?.mode==='stored500'&&s.run===run&&s.symbol==='NVDA'&&s.question===question,'unexpected bars run')
    if(s.status==='collecting'||s.status==='blocked')return s
    priceId??=s.input?.priceId
    check(['open','completed'].includes(s.status)&&s.input?.window===500&&validId(priceId)&&
      priceId===s.input.priceId&&s.input.symbol==='NVDA'&&s.input_id,'unexpected bars input')
    return s
  }
  const invoke=(op,data={})=>{
    callbacks.signal?.throwIfAborted()
    return call({action:op==='read'?'read':'step',choice_json:JSON.stringify({stage1:true,run,op,...data})})
  }
  const first=await invoke('read')
  const absent=first?.isError&&first.content?.[0]?.text==='run not found'
  const initial=absent?null:decode(first)
  if(queued)check(initial?.run===run&&initial.symbol==='NVDA'&&initial.question===question,'unknown queue request')
  const waiting=queued&&initial.status==='queued'
  let state=absent||waiting?null:verify(initial)
  const expired=state?.status==='collecting'&&Date.now()-Date.parse(state.collectionStartedAt??state.created)>=60000
  if(absent||waiting||expired){
    const pages=await readPages500(getBars,callbacks.signal)
    priceId=pages[0].priceId
    let reply
    try{reply=await invoke(queued?'begin':'start500',{question,symbol:'NVDA',pages,secProof,refreshSec})}
    catch{reply=await invoke('read')}
    state=verify(decode(reply))
  }
  if(state.status!=='open')return {reason:state.status,state,steps:0}
  const checked=async args=>{
    const response=await call(args)
    if(!response?.isError)verify(decode(response))
    return response
  }
  return drive({...callbacks,call:checked,run,inputId:state.input_id})
}
