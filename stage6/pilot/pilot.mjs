import {snapshot} from '../../lib/alpaca/snapshot.mjs'
import {SYMBOLS} from '../../lib/alpaca/adapter.mjs'
import {openD1,writerD1} from './d1.mjs'
import {siteIdentity} from './identity.mjs'
import {rank,select} from './rank.mjs'

import {days} from './days.mjs'

export const pilotTools=['inspect_dev_session','complete_dev_session'].map((name,i)=>({
 name,description:i?'Run five v24 jobs and atomically save the complete signed-in owner brief for this NY close in private Dev. Zero provider calls. Submit the same JSON as inspect, with token and five complete jobs.':
 'Read owner Dev status with {}. Or pass payload JSON {day,holdings:[tickers],effectiveAt,readAt,jobs?}. Returns ranked selection, token and engine evidence for optional jobs keyed by symbol with {question,fact:{cik,url,filed,period,value,priorYearValue},decisions:[{name,reason}],limitations:[]}. No provider calls.',
 inputSchema:{type:'object',properties:{payload:{type:'string'}},required:i?['payload']:[],additionalProperties:false},
 annotations:{readOnlyHint:!i,destructiveHint:false,openWorldHint:false,idempotentHint:true}
}))
const digest=async x=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(x)))),b=>b.toString(16).padStart(2,'0')).join('')
const roles=['בתיק','בתיק','מחוץ לתיק','מחוץ לתיק','מעקב מתחלף']
const guard=(ok,msg)=>{if(!ok)throw Error(msg)}
export async function panel(data,day,held,last){
 const rows=await Promise.all(SYMBOLS.map(async symbol=>{
  const bars=data.bySymbol[symbol]
  guard(data.checks[symbol]?.status==='ok'&&bars?.length===500&&bars.at(-1).day===day,'stale_panel')
  return {symbol,priceId:await digest([symbol,'sip','raw',bars]),bars:bars.slice(-300),source:'Alpaca SIP',basis:'raw',currency:'USD',timeframe:'1Day'}
 }))
 const ranked=rank(rows),symbols=select(ranked,held,[],last)
 if(held.includes(symbols[4]))symbols[4]=ranked.filter(r=>!held.includes(r.symbol)&&!symbols.includes(r.symbol)).sort((a,b)=>(last.get(a.symbol)||'').localeCompare(last.get(b.symbol)||''))[0]?.symbol
 guard(symbols.every((s,i)=>!!s&&held.includes(s)===(i<2)),'portfolio_coverage')
 return {rows,picks:symbols.map(s=>ranked.find(r=>r.symbol===s))}
}
export async function pilot(env,headers,args,commit,now=Date.now()){
 const user={userId:headers.get('oai-authenticated-user-id'),email:headers.get('oai-authenticated-user-email')}
 const db=env.DB,getChatGPTUser=async()=>user
 guard(env.S5_MODE==='five'&&user.email&&user.email.toLowerCase()===env.S5_OWNER_EMAIL?.toLowerCase()&&
   user.userId&&await siteIdentity(getChatGPTUser,db)()===user.userId,'access_denied')
 const options={db,ownerId:user.userId,getChatGPTUser,key:Uint8Array.from(atob(env.S5_KEY),c=>c.charCodeAt(0))}
 const reader=openD1(options),last=new Map(),completed=[]
 for(const expected of ['2026-12-22','2026-12-23','2026-12-24',...days]){
  const saved=await reader.read({expected,mode:'five'})
  if(saved){completed.push(expected);for(const e of saved.entries)last.set(e.symbol,expected)}
 }
 if(!args.payload&&!commit)return {days,completed,mode:'five',path:'/review'}
 const {day,holdings,effectiveAt,readAt,token,jobs={}}=JSON.parse(args.payload)
 guard(days.includes(day)&&now>=Date.parse(day+'T21:00:00Z')&&now<Date.parse(day)+36*3600000,'outside_session')
 if(completed.includes(day))return {day,status:'already_complete',completed}
 guard(Array.isArray(holdings)&&holdings.every(s=>/^[A-Z]{1,6}$/.test(s))&&Date.parse(effectiveAt)<=Date.parse(readAt)&&
  Date.parse(readAt)>=Date.parse(day+'T21:00:00Z')&&Date.parse(readAt)<=now+60000&&now-Date.parse(readAt)<7200000,'invalid_portfolio')
 const {rows,picks}=await panel(await snapshot(db,now),day,holdings,last)
 const identity=await digest([day,rows.map(r=>r.priceId),holdings,effectiveAt,readAt,picks.map(p=>p.symbol)])
 guard((!commit&&!token)||token===identity,'changed_panel')
 const entries=[],pending={}
 for(const [i,p] of picks.entries()){
  const {symbol,metrics}=p,j=jobs[symbol]
  if(!j&&!commit)continue
  guard(j?.fact&&Array.isArray(j.decisions)&&j.decisions.every(d=>!('revision' in d)),'invalid_job')
  const {cik,url,filed,period,value,priorYearValue}=j.fact
  const {live}=await import('./live.mjs')
  const result=await live({row:rows.find(r=>r.symbol===symbol),question:j.question,fact:{cik,url,filed,period,value,priorYearValue},decisions:j.decisions,limitations:j.limitations})
  if(!result.report){pending[symbol]=result.context;continue}
  const {summary,evidence,trace,limitations}=result.report
  guard(trace.some(t=>t.name==='delegate')&&trace.some(t=>t.name==='filing'),'incomplete_research')
  entries.push({day,symbol,role:roles[i],summary,close:metrics.close,change:metrics.changePct,
    sources:[url],notices:[{id:'read',message:readAt},{id:'draft',message:effectiveAt}],
    report:{limitations,evidence:evidence.map(({id,label,value,unit,source})=>({id,label,value,unit,source})),trace}})
 }
 if(!commit)return {day,token:identity,picks,pending,ready:entries.length}
 guard(entries.length===5,'incomplete_research')
 const count=await writerD1(options).put({day,entries})
 const saved=await reader.read({expected:day,mode:'five'})
 guard(JSON.stringify(saved)===JSON.stringify({day,entries}),'readback_failed')
 return {day,status:count?'saved':'already_complete',reports:5,scanned:50,credits:0,path:'/review'}
}
