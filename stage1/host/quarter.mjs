// openText returns the text of a public web result. Never send the user's question.
export async function quarter(openText){
 const index=await openText('https://data.sec.gov/submissions/CIK0001045810.json',0,99000)
 const issuer=JSON.parse(index.split('\nL0: ')[1].trim())
 const x=issuer.filings.recent,i=x.form.findIndex(f=>/^10-[KQ](\/A)?$/.test(f))
 if(Number(issuer.cik)!==1045810||i<0||x.form[i]!=='10-Q')throw Error('manual filing review required')
 const accession=x.accessionNumber[i],period=x.reportDate[i],date=x.filingDate[i]
 if(!/^0001045810-\d{2}-\d{6}$/.test(accession)||!/^\d{4}-\d\d-\d\d$/.test(period)||
    x.primaryDocument[i]!=='nvda-'+period.replaceAll('-','')+'.htm')throw Error('unexpected document')
 const url='https://www.sec.gov/Archives/edgar/data/1045810/'+accession.replaceAll('-','')+'/'+x.primaryDocument[i]
 const doc=await openText(url,160,11000)
 const rows=doc.split('\n').map(s=>s.replace(/^L\d+: /,'').trim())
 const start=rows.indexOf('Condensed Consolidated Statements of Income')
 const section=rows.slice(start,start+38)
 const label=new Date(period+'T00:00:00Z').toLocaleDateString('en-US',{timeZone:'UTC',month:'short',day:'numeric',year:'numeric'})
 const column=section.findIndex(s=>s.includes('Three Months Ended'))
 if(start<0||column<0||!section.some(s=>s.startsWith('(In millions'))||
   !section[column+1]?.replace(/^[|\s]+/,'').startsWith(label))throw Error('unexpected quarterly columns')
 function metric(name){
  const line=section.slice(column+2).find(s=>s.startsWith(name+'  |'))
  const value=line?.slice(name.length).match(/^[|\s]+\$[|\s]+(\d{1,3}(?:,\d{3})*|\d+)(?=[\s|])/)
  if(!value)throw Error('missing metric '+name)
  return Number(value[1].replaceAll(',',''))
 }
 return {url,accession,date,period,revenue:metric('Revenue'),income:metric('Net income'),retrievedAt:new Date().toISOString()}
}
