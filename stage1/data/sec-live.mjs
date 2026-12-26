import {companyFactsUrl,filingUrl,secHeaders,selectFiling} from './filing.mjs'
import {validateInput} from '../integration/gate.mjs'

const check=(ok,why)=>{if(!ok)throw Error('SEC: '+why)}
const day=d=>typeof d==='string'&&/^\d{4}-\d\d-\d\d$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d
const utc=t=>typeof t==='string'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(t)&&Number.isFinite(Date.parse(t))&&new Date(t).toISOString().slice(0,19)===t.slice(0,19)

// The host can corroborate a filing. Its observation is not a signed SEC response.
function hostReport(p,asOf){
 check(p&&typeof p==='object'&&!Array.isArray(p)&&Object.keys(p).every(k=>
   ['accession','date','period','url','revenue','income','retrievedAt'].includes(k)),'unexpected host fields')
 const {accession,date,period,url,revenue,income,retrievedAt}=p
 check(url===filingUrl(accession,period)&&day(date)&&period<=date&&date<asOf.slice(0,10)&&
   date.slice(2,4)===accession.slice(11,13),'filing identity or cutoff')
 const age=Date.parse(asOf)-Date.parse(retrievedAt)
 check(utc(retrievedAt)&&age>=0&&age<=300000&&date<retrievedAt.slice(0,10),'host timestamp')
 check(Number.isSafeInteger(revenue)&&revenue>0&&Number.isSafeInteger(income),'invalid amounts')
 return {title:'SEC · NVDA · host observation',accession,date,period,url,documentUrl:url,retrievedAt,
   usd_millions:{revenue,net_income:income},via:'ChatGPT web',
   note:'הכנסות ורווח נקי במיליוני דולר לפי מסמך שבדק המארח. לא אומת שזה הדוח האחרון.'}
}
function consistent(r,base){
 if(!base)return
 check(r.period>=base.period&&r.date>=base.date,'filing regression')
 if(r.period===base.period||r.accession===base.accession||base.url===r.documentUrl){
   check(r.period===base.period&&r.date===base.date&&
     (base.accession?base.accession===r.accession:base.url===r.documentUrl)&&
     r.usd_millions.revenue===base.usd_millions.revenue&&
     r.usd_millions.net_income===base.usd_millions.net_income,'conflicting filing')
 }
}

export async function attachSec(input,{get=fetch,proof}={}){
 validateInput(input)
 const q=input.dataQuality,asOf=q.asOf,base=input.sources.sec
 check(utc(asOf)&&q.requests<9,'cutoff or request cap')
 let report,error
 if(proof!==undefined){
   report=hostReport(proof,asOf)
   consistent(report,base)
 }else{
   try{
     const res=await get(companyFactsUrl,{method:'GET',headers:{...secHeaders,Accept:'application/json'},
       credentials:'omit',redirect:'error',signal:AbortSignal.timeout(8000)})
     check(res.ok&&!res.redirected&&(!res.url||res.url===companyFactsUrl),'HTTP '+res.status)
     report=selectFiling(await res.json(),asOf,base)
     consistent(report,base)
     report.retrievedAt=new Date().toISOString()
   }catch(e){
     report=null
     error=/^SEC: HTTP \d{3}$/.test(e?.message)?e.message.slice(5):'unverified filing'
   }
 }
 const {manifest,...rest}=input
 const next={...rest,sources:{...input.sources},dataQuality:{...q,requests:q.requests+1,errors:{...q.errors}},
   limitations:[...input.limitations]}
 if(report){
   if(base?.origin==='archive')next.sources.secArchive=base
   next.sources.sec={...report,origin:'refresh'}
   delete next.dataQuality.errors.sec
   next.dataQuality.refreshed=[...new Set([...q.refreshed,'sec'])]
   next.dataQuality.secStatus=proof===undefined?'company_facts':'host_checked'
   next.limitations=next.limitations.map(x=>x.replace('All non-price sources are archived.','Non-price sources other than SEC are archived.'))
   next.limitations.push('SEC figures are period-specific. Latest filing status is not guaranteed.')
 }else{
   next.dataQuality.errors.sec=error
   next.dataQuality.secStatus=base?.via?'prior_host':base?.origin==='archive'?'archive':'unverified'
   next.limitations.push('SEC lookup failed. Any retained figures are dated context only.')
 }
 validateInput(next)
 const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(next)))
 next.manifest=Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('')
 return Object.assign(input,next)
}
