// Run on the ChatGPT host. Only numerical observations leave the search adapter.
export async function retrieve(open){
 const urls=['https://stockanalysis.com/stocks/nvda/history/?range=daily','https://www.investing.com/equities/nvidia-corp-historical-data','https://www.sec.gov/Archives/edgar/data/1045810/000104581026000101/nvda-20261025.htm']
 const [a,b,c]=await Promise.all(urls.map((u,i)=>open(u,[127,105,159][i])))
 const rows=(s,index)=>s.split('\n').filter(x=>/^L\d+: [A-Z][a-z]{2} \d+, \d{4} +\|/.test(x)).map(x=>{
   const fields=x.replace(/^L\d+: /,'').split('|')
   return [new Date(fields[0].trim()+' UTC').toISOString().slice(0,10),Number(fields[index])]
 })
 if(!a.includes('NVIDIA (NVDA)')||!b.includes('NVDA')||!b.includes('NVIDIA')||!c.includes(urls[2])||!c.includes('Three Months Ended')||!c.includes('Oct 25, 2026'))throw Error('unsupported source')
 const metric=name=>Number(c.split('\n').find(x=>x.match(/^L\d+: /)&&x.split(': ')[1]?.startsWith(name+'  |'))?.match(/\$[\s|]*([\d,]+)/)?.[1].replaceAll(',',''))
 const prices=rows(a,4).slice(0,50).reverse(),confirmation=rows(b,1).slice(0,2).reverse()
 const revenue=metric('Revenue'),income=metric('Net income')
 if(prices.length!==50||confirmation.length!==2||!income||!revenue)throw Error('missing public observations')
 return {symbol:'NVDA',prices,confirmation,revenue,income,filing:urls[2],retrievedAt:new Date().toISOString()}
}
