import archive from '../../cloud245/private/input.json' with {type:'json'}
import {lastSession,previousSession} from './collect.mjs'
import {validateInput} from '../integration/gate.mjs'

const check=(ok,why)=>{if(!ok)throw Error('stored NVDA: '+why)}
async function digest(value){
 const bytes=new TextEncoder().encode(JSON.stringify(value))
 const hash=await crypto.subtle.digest('SHA-256',bytes)
 return Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('')
}

// Decode the read-only Dev snapshot. A matching priceId verifies coherence
// across pages, not feed authenticity, exchange finality or adjustments.
export async function fromStored500(pages,now=Date.now()){
 check(Array.isArray(pages)&&pages.length===5,'five pages required')
 const expectedDay=lastSession(now),asOf=new Date(now).toISOString()
 check(expectedDay,'outside session calendar')
 const priceId=pages[0]?.priceId
 check(typeof priceId==='string'&&/^[0-9a-f]{64}$/.test(priceId),'invalid snapshot ID')
 const history50=[]
 for(const [i,p] of pages.entries()){
   check(p?.symbol==='NVDA'&&p.source==='Alpaca SIP'&&p.basis==='raw'&&p.currency==='USD'&&p.timeframe==='1Day','invalid instrument')
   check(p.priceFinal===false&&p.trading_approved===false,'invalid permissions')
   check(p.priceId===priceId&&p.total===500&&p.offset===i*100&&p.nextOffset===(i===4?null:(i+1)*100)&&Array.isArray(p.bars)&&p.bars.length===100,'inconsistent page')
   for(const bar of p.bars){
     check(bar&&typeof bar==='object'&&Object.keys(bar).length===6,'invalid bar shape')
     // Same field order as Dev history.verified() and daily.barFor().
     const {day,open,high,low,close,volume}=bar
     history50.push({day,open,high,low,close,volume})
   }
 }
 let expected=expectedDay
 for(let i=499;i>=0;i--){
   check(history50[i].day===expected,'missing, duplicate or stale session')
   if(i)expected=previousSession(expected)
 }
 check(await digest(['NVDA','sip','raw',history50])===priceId,'snapshot digest mismatch')
 const sources=structuredClone(archive.sources)
 for(const s of Object.values(sources))s.origin='archive'
 sources.prices={title:'Alpaca SIP · NVDA',date:expectedDay,origin:'stored',retrievedAt:asOf,
   note:'500 נרות יומיים מהעותק השמור. מחירים ללא התאמות וללא אימות עצמאי.'}
 const indicators=Object.fromEntries([20,50,100,200].map(n=>['close_'+n+'_sma',history50.slice(-n).reduce((v,b)=>v+b.close,0)/n]))
 const input={symbol:'NVDA',source:'Alpaca SIP',priceId,basis:'raw',currency:'USD',timeframe:'1Day',
   bars:history50.slice(-2),history50,indicators,indicatorHistoryCount:500,sources,price_as_of:asOf,
   quality:{status:'unconfirmed',independentConfirmation:false,issues:[],warnings:['Stored SIP bars without corporate action adjustment']},
   limitations:['Single stored raw feed. No exchange finality or trading approval. All non-price sources are archived.'],
   dataQuality:{asOf,expectedDay,requests:0,storedPages:5,refreshed:[],errors:{},mode:'unconfirmed',priceFinal:false}}
 validateInput(input)
 input.manifest=await digest(input)
 return input
}
