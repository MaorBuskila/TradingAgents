// Only fixed public documents. HTML is parsed as text, never evaluated.
export const documents={
 publicPrices:'https://stockanalysis.com/stocks/nvda/history/?range=daily',
 publicReport:'https://www.sec.gov/Archives/edgar/data/1045810/000104581026000101/nvda-20261025.htm'
}
const check=(ok,msg)=>{if(!ok)throw Error(msg)}
const plain=s=>s.replace(/<[^>]+>/g,' ').replace(/&(?:nbsp|#160|#x0*a0);/gi,' ').replace(/\s+/g,' ').trim()
function numeric(s){
 check(/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(s),'invalid number')
 return Number(s.replaceAll(',',''))
}
export function stockHistory(html,end,previous){
 check(end&&html.length<4e6,'no usable price history')
 const label=plain(html.slice(0,350000))
 check(/NVIDIA (?:Corporation )?\(\s*NVDA\s*\)/i.test(label)&&/NASDAQ:\s*NVDA\b.{0,70}\bUSD\b/i.test(label),'issuer or currency mismatch')
 const table=Array.from(html.matchAll(/<table\b[^>]*>[\s\S]*?<\/table>/gi),m=>m[0])
   .find(t=>/Date Open High Low Close Adj\.? Close Change Volume/i.test(plain(t)))
 check(table,'unexpected price columns')
 let expected=end
 const history=[]
 for(const m of table.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)){
  const cells=Array.from(m[1].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi),x=>plain(x[1]))
  if(!cells.length)continue
  check(cells.length===8,'unexpected price row')
  const date=new Date(expected+'T00:00:00Z').toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric',timeZone:'UTC'})
  check(cells[0]===date,'stale, missing or duplicate close')
  const [open,high,low,close]=cells.slice(1,5).map(numeric),volume=numeric(cells[7])
  check([open,high,low,close].every(x=>Number.isFinite(x)&&x>0&&x>=low&&x<=high)&&Number.isSafeInteger(volume)&&volume>0,'invalid price row')
  history.push({day:expected,symbol:'NVDA',open,high,low,close,volume})
  if(history.length===50)break
  expected=previous(expected)
 }
 check(history.length===50,'short history')
 return history.reverse()
}
export function publicReport(html,asOf,baseline,submission){
 const {date,period,accession,documentUrl:url}=submission??{
   date:'2026-12-09',period:'2026-10-25',accession:'0001045810-26-000101',documentUrl:documents.publicReport
 }
 check(date<asOf.slice(0,10)&&period<=date&&html.length<14e6,'filing cutoff')
 const body=plain(html)
 check(/NVIDIA Corporation/i.test(body)&&/\bNVDA\b/.test(body)&&/10-Q/.test(body),'filing issuer mismatch')
 const income=body.match(/Condensed Consolidated Statements of Income\s*\(In millions, except per share data\)\s*\(Unaudited\) Three Months Ended (?:((?:Six|Nine) Months Ended) )?([A-Za-z]+ \d{1,2}, \d{4}) [A-Za-z]+ \d{1,2}, \d{4} ((?:[A-Za-z]+ \d{1,2}, \d{4} ){0,2})Revenue \$\s*([\d,]+)\s[\s\S]{0,2100}?Net income \$\s*([\d,]+)\s/i)
 check(income,'missing income statement')
 const label=new Date(period+'T00:00:00Z').toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric',timeZone:'UTC'})
 check(income[2]===label&&(income[1]?income[3].startsWith(label+' ')&&income[3].split(',').length===3:!income[3]),'filing period mismatch')
 const revenue=numeric(income[4]),net_income=numeric(income[5])
 check(Number.isSafeInteger(revenue)&&revenue>0&&Number.isSafeInteger(net_income),'filing amounts')
 if(!submission||baseline.url===url)check(baseline.url===url&&revenue===baseline.usd_millions.revenue&&net_income===baseline.usd_millions.net_income,'filing changed')
 return {title:'SEC · NVDA 10-Q',url,date,period,accession,usd_millions:{revenue,net_income},
   note:submission?'דוח רבעוני מזוהה לפי רשימת הדיווחים של ה־SEC. הנתונים במיליוני דולרים.':'דוח רבעוני שנקרא מחדש מה־SEC. אין אימות שזה הדוח האחרון. הנתונים במיליוני דולרים.'}
}
