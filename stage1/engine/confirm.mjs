import {lastSession} from '../data/collect.mjs'
import {companyFactsUrl,verifyFiling} from '../data/filing.mjs'
import {documents} from '../data/fallback.mjs'
const check=(ok,msg)=>{if(!ok)throw Error(msg)}
// Host observations are cross-checks, never an arbitrary replacement for the accepted input.
export function confirm(i,w){
 const q=i.dataQuality,s=i.sources
 check(w.symbol==='NVDA'&&i.symbol==='NVDA'&&i.currency==='USD'&&i.basis==='raw','host identity')
 check(Math.abs(Date.parse(w.retrievedAt)-Date.parse(q.asOf))<300000,'host timestamp')
 const verified=q.mode==='verified'
 check(q.priceFinal===verified&&(!verified||i.quality?.independentConfirmation===true),'host finality mismatch')
 check(Array.isArray(w.prices)&&w.prices.length===50&&Array.isArray(w.confirmation)&&w.confirmation.length===2,'host history size')
 const known=new Map(i.history50.map(b=>[b.day,b]))
 const end=i.history50.at(-1).day
 let expected=lastSession(Date.parse(q.asOf))
 check(expected&&expected===q.expectedDay&&end<=expected,'host cutoff mismatch')
 const closeEnough=(a,b)=>Number.isFinite(a)&&a>0&&Math.abs(a-b)<.0051
 for(let j=49;j>=0;j--){
   const row=w.prices[j]
   check(expected&&Array.isArray(row)&&row.length===2&&row[0]===expected&&Number.isFinite(row[1])&&row[1]>0,'invalid host session')
   const b=known.get(expected)
   if(expected<=end){
     check(b&&(!b.symbol||b.symbol==='NVDA')&&closeEnough(b.close,row[1]),'host history mismatch')
   }else check(q.mode==='historical','host cannot replace refreshed prices')
   if(j>=48){
     const ref=w.confirmation[j-48]
     check(Array.isArray(ref)&&ref.length===2&&ref[0]===expected&&closeEnough(ref[1],row[1])&&(!b||closeEnough(ref[1],b.close)),'host confirmation mismatch')
   }
   expected=lastSession(Date.parse(expected+'T00:00:00Z'))
 }
 check(w.prices[0][0]<=end,'host window lacks overlap')
 check(w.factsUrl===undefined||w.factsUrl===companyFactsUrl,'host SEC source')
 const report=verifyFiling(s,w)
 const source={origin:'refresh',retrievedAt:w.retrievedAt,via:'ChatGPT web'}
 const price={...source,title:'Stock Analysis · NVDA',date:q.expectedDay,url:documents.publicPrices,note:'נבדקו 50 מחירי סגירה בלבד, ללא מחזורי מסחר.'}
 if(q.mode==='historical'){
   s.archivedBars=s.prices
   s.prices=price
   i.source='Stock Analysis · host checked closes'
   i.history50=w.prices.map(([day,close])=>({symbol:'NVDA',day,close}))
   i.bars=i.history50.slice(-2)
   i.indicators=Object.fromEntries([20,50].map(n=>['close_'+n+'_sma',w.prices.slice(-n).reduce((a,x)=>a+x[1],0)/n]))
   i.indicatorHistoryCount=50
   i.limitations=['Only closing prices were refreshed. No current OHLCV data. No dividend adjustment or trading signal.']
 }else s.hostPrices=price
 s.hostConfirmation={...source,title:'Investing.com · NVDA',date:q.expectedDay,url:'https://www.investing.com/equities/nvidia-corp-historical-data',note:'נבדקו שתי הסגירות האחרונות. ייתכן מקור נתונים משותף.'}
 if(!s.secArchive&&s.sec.origin==='archive')s.secArchive=s.sec
 s.sec={...report,...source,title:'SEC · NVDA 10-Q',url:w.factsUrl??w.filing,date:report.date,period:report.period,usd_millions:{revenue:w.revenue,net_income:w.income},note:'הכנסות ורווח נקי במיליוני דולר. נבדק הדוח לתקופה זו בלבד.'}
 i.limitations.push('Host checked two public price tables and two 10-Q figures. Other archive fields are dated context. Raw prices have no settlement approval.')
 q.requests+=3
 q.refreshed=Object.keys(s).filter(k=>s[k].origin==='refresh')
 q.hostChecked=true
 if(verified)return i
 q.mode='unconfirmed'
 q.priceFinal=false
 i.price_as_of=q.expectedDay+'T23:00:00.000Z'
 i.quality={status:'unconfirmed',independentConfirmation:false,issues:[],warnings:['Two publishers, underlying feed independence unknown']}
 return i
}
