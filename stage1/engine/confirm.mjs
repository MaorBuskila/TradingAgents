import {documents} from '../data/fallback.mjs'
const check=(ok,msg)=>{if(!ok)throw Error(msg)}
// Host observations are cross-checks, never an arbitrary replacement for the accepted input.
export function confirm(i,w){
 const q=i.dataQuality,s=i.sources
 check(w.symbol==='NVDA'&&w.filing===documents.publicReport,'host identity')
 check(Math.abs(Date.parse(w.retrievedAt)-Date.parse(q.asOf))<300000,'host timestamp')
 const match=(rows,n)=>Array.isArray(rows)&&rows.length===n&&rows.every(([d,c],j)=>{
   const b=i.history50.at(j-n)
   return b.day===d&&Number.isFinite(c)&&Math.abs(c-b.close)<.0051
 })
 check(match(w.prices,50)&&match(w.confirmation,2)&&w.prices.at(-1)[0]===q.expectedDay,'host history mismatch')
 const report=s.secArchive??s.sec
 check(report.url===w.filing&&report.period==='2026-10-25'&&w.revenue===report.usd_millions.revenue&&w.income===report.usd_millions.net_income,'host filing mismatch')
 const source={origin:'refresh',retrievedAt:w.retrievedAt,via:'ChatGPT web'}
 const price={...source,title:'Stock Analysis · NVDA',date:q.expectedDay,url:documents.publicPrices,note:'נבדקו 50 מחירי סגירה בלבד, ללא מחזורי מסחר.'}
 if(q.mode==='historical'){
   s.archivedBars=s.prices
   s.prices=price
   i.source='Stock Analysis · host checked closes'
   i.history50=w.prices.map(([day,close])=>({symbol:'NVDA',day,close}))
   i.indicators=Object.fromEntries([20,50].map(n=>['close_'+n+'_sma',w.prices.slice(-n).reduce((a,x)=>a+x[1],0)/n]))
   i.indicatorHistoryCount=50
   i.limitations=['Only closing prices were refreshed. OHLCV bars are archival. No dividend adjustment or trading signal.']
 }else s.hostPrices=price
 s.hostConfirmation={...source,title:'Investing.com · NVDA',date:q.expectedDay,url:'https://www.investing.com/equities/nvidia-corp-historical-data',note:'נבדקו שתי הסגירות האחרונות. ייתכן מקור נתונים משותף.'}
 if(!s.secArchive)s.secArchive=s.sec
 if(s.sec.period===report.period)s.sec={...source,title:'SEC · NVDA 10-Q',url:w.filing,date:report.date,period:report.period,usd_millions:{revenue:w.revenue,net_income:w.income},note:'הכנסות ורווח נקי במיליוני דולר. נבדק הדוח לתקופה זו בלבד.'}
 i.limitations.push('Host checked two public price tables and two 10-Q figures. Other archive fields are dated context. Raw prices have no settlement approval.')
 q.requests+=3
 q.refreshed=Object.keys(s).filter(k=>s[k].origin==='refresh')
 q.hostChecked=true
 q.mode='unconfirmed'
 q.priceFinal=false
 i.price_as_of=q.expectedDay+'T23:00:00.000Z'
 i.quality={status:'unconfirmed',independentConfirmation:false,issues:[],warnings:['Two publishers, underlying feed independence unknown']}
 return i
}
