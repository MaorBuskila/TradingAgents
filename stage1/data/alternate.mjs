// HTML observations only. Never infer adjustments or settlement from two publishers.
const chart={url:'https://chartexchange.com/symbol/nasdaq-nvda/historical/',title:'ChartExchange · NVDA'}
const investing={url:'https://www.investing.com/equities/nvidia-corp-historical-data',title:'Investing.com · NVDA'}
const check=(ok,msg)=>{if(!ok)throw Error(msg)}
const plain=s=>s.replace(/<[^>]+>/g,' ').replace(/&(?:nbsp|#160|#x0*a0);/gi,' ').replace(/\s+/g,' ').trim()
function number(s){
 check(/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(s),'invalid quote')
 const n=Number(s.replaceAll(',',''))
 check(Number.isFinite(n)&&n>0,'invalid quote')
 return n
}
async function tableRows(get,source,identity,columns){
 const r=await get(source.url,{method:'GET',redirect:'error',credentials:'omit',signal:AbortSignal.timeout(8000)})
 check(r.ok&&!r.redirected&&(!r.url||r.url===source.url)&&Number(r.headers.get('content-length'))<4e6,'price page unavailable')
 const html=await r.text()
 check(html.length<4e6,'price page oversized')
 const body=html.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi,' ')
 check(identity.test(plain(body)),'price page identity')
 const tables=Array.from(body.matchAll(/<table\b[^>]*>[\s\S]*?<\/table>/gi),m=>m[0])
   .filter(t=>{
     const head=t.split(/<tbody\b/i)[0]
     const labels=Array.from(head.matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>/gi),m=>plain(m[1]))
     return columns.test((labels.join(' ')||plain(head)).replace(/\s+/g,' ').trim())
   })
 check(tables.length===1,'unknown price table')
 return Array.from(tables[0].matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi),m=>
   Array.from(m[1].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi),c=>plain(c[1]))).filter(c=>c.length)
}
export async function alternate(get,expectedDay,previous){
 const rows=await tableRows(get,chart,/\bNVDA\s+Nvidia\b.{0,80}\bNASDAQ\b.{0,160}\bUSD\b.{0,1500}\bNVDA Historical Prices\b/i,
   /^Date\s*(?:\(\s*E[SD]T\s*\)\s*)?Open High Low Close Change Volume\b/i)
 check(rows.length>=50,'short price window')
 const history=[]
 let day=expectedDay
 for(const cells of rows.slice(0,50)){
   check(cells.length===9&&cells[0]===day&&/^\d{4}-\d\d-\d\d$/.test(day),'unexpected session')
   const [open,high,low,close]=cells.slice(1,5).map(number)
   check(low<=Math.min(open,close)&&high>=Math.max(open,close)&&Number.isSafeInteger(number(cells[6])),'invalid OHLCV')
   history.push({day,symbol:'NVDA',close})
   day=previous(day)
 }
 return {...chart,history:history.reverse()}
}
export async function corroborate(get,history){
 const rows=await tableRows(get,investing,/\bNVIDIA Corporation \(\s*NVDA\s*\).{0,80}\bNASDAQ\b.{0,80}Currency in USD\b/i,
   /^Date Close Adj\.? Close Open High Low Vol\.? Change/i)
 check(rows.length>=2&&history.length>=2&&history.at(-2).day<history.at(-1).day,'short confirmation')
 for(const [j,b] of history.slice(-2).reverse().entries()){
   const cells=rows[j]
   const date=new Date(b.day+'T00:00:00Z').toLocaleDateString('en-US',{month:'short',day:'2-digit',year:'numeric',timeZone:'UTC'})
   check(b.symbol==='NVDA'&&Number.isFinite(b.close)&&b.close>0&&cells.length===8&&cells[0]===date&&
     Math.abs(number(cells[1])-b.close)<.0051,'unconfirmed close')
 }
 return {...investing}
}
