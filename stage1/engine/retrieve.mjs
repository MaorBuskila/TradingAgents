import {selectFiling,companyFactsUrl} from '../data/filing.mjs'
import {documents} from '../data/fallback.mjs'

// Three lookups. The SEC document URL is an identifier, not a fourth request.
export async function retrieve(open,getFacts=async url=>JSON.parse(await open(url,1))){
 const [a,b,facts]=await Promise.all([
  open(documents.publicPrices,127),
  open('https://www.investing.com/equities/nvidia-corp-historical-data',105),
  getFacts(companyFactsUrl)
 ])
 const retrievedAt=new Date().toISOString()
 const report=selectFiling(facts,retrievedAt)
 const rows=(s,index)=>s.split('\n').filter(x=>/^L\d+: [A-Z][a-z]{2} \d+, \d{4} +\|/.test(x)).map(x=>{
   const fields=x.replace(/^L\d+: /,'').split('|')
   return [new Date(fields[0].trim()+' UTC').toISOString().slice(0,10),Number(fields[index])]
 })
 if(!a.includes('NVIDIA (NVDA)')||!b.includes('NVDA')||!b.includes('NVIDIA'))throw Error('unsupported source')
 const prices=rows(a,4).slice(0,50).reverse(),confirmation=rows(b,1).slice(0,2).reverse()
 if(prices.length!==50||confirmation.length!==2)throw Error('missing public observations')
 return {symbol:'NVDA',prices,confirmation,revenue:report.usd_millions.revenue,income:report.usd_millions.net_income,
   filing:report.documentUrl,period:report.period,accession:report.accession,factsUrl:companyFactsUrl,retrievedAt}
}
