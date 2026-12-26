// Inject an authorized web reader that returns visible text, including SEC URLs.
// Candidate discovery never supplies numbers. All amounts are extracted from EDGAR.
function check(ok,message){if(!ok)throw Error(message)}
function iso(d){return /^\d{4}-\d\d-\d\d$/.test(d)&&new Date(d).toISOString().slice(0,10)===d}
export function decode(cik,url,index,document,day){
  const prefix='https://www.sec.gov/Archives/edgar/data/'+cik+'/'
  check(url.startsWith(prefix)&&/^\d{18}\/[\w.-]+\.htm$/.test(url.slice(prefix.length)),'issuer')
  const [acc,name]=url.slice(prefix.length).split('/')
  check(index.includes(acc.replace(/(.{10})(..)(.*)/,'$1-$2-$3'))&&document.includes(url),'accession')
  const link=index.split('\n').find(l=>l.includes('†'+name+'】'))
  const q=link?.includes('10-Q')
  check(q||link?.includes('EX-99.1'),'form')
  const field=tag=>index.split(tag+'\n')[1]?.match(/L\d+: (\d{4}-\d\d-\d\d)/)?.[1]
  const filed=field('Filing Date')
  let period=field('Period of Report')
  // Conservative daily boundary. Exclude same-day filings without a market-close timestamp.
  check(iso(day)&&iso(filed)&&filed<day,'unavailable filing')
  const lines=document.replace(/\u00a0/g,' ').split('\n')
  const i=lines.findIndex(l=>/^L\d+: (?:net |total )?(?:revenues?|sales)\s+\|.*\d+,\d{3}/i.test(l))
  check(i>0,'revenue row')
  const header=lines.slice(Math.max(0,i-18),i).join(' ')
  check(/three months ended|quarter ended|Q4 FY/i.test(header),'quarterly columns')
  if(!q){
    const normalized=document.replace(/L\d+: /g,'').replaceAll('|',' ').replace(/\s+/g,' ')
    const date=normalized.match(/(?:fiscal year ended|quarter ended.{0,70}?)\s*([A-Z][a-z]{2,})\.? (\d{1,2}), (20\d\d)/i)
    check(date,'exhibit quarter date')
    period=new Date(date[1]+' '+date[2]+', '+date[3]+' UTC').toISOString().slice(0,10)
  }
  check(iso(period)&&period<filed&&Date.parse(day)-Date.parse(period)<160*86400000,'period')
  const year=Number(period.slice(0,4))
  check(header.includes(String(year))&&header.includes(String(year-1)),'comparative years')
  const unit=header.match(/in\s+(thousands|millions)/i)?.[1]||
    lines.slice(0,i).join(' ').match(/tables are presented in U.S. dollars in (millions)/i)?.[1]
  check(unit,'scale')
  const pair=lines[i].split('|').map(x=>x.trim()).filter(x=>/^[\d,]+$/.test(x)&&x.length)
  const [value,priorYearValue]=pair.slice(0,2).map(x=>Number(x.replaceAll(',',''))/(unit.toLowerCase()==='thousands'?1000:1))
  check(value>0&&priorYearValue>0,'amounts')
  return {cik,period,filed,url,value,priorYearValue,unit:'USD millions',metric:'Quarterly revenue'}
}

export async function refreshSEC({symbol,cik,day,read,search}){
  check(Number.isSafeInteger(cik)&&cik>0&&/^[A-Z]{1,6}$/.test(symbol)&&iso(day),'issuer key')
  const base='https://www.sec.gov/Archives/edgar/data/'+cik+'/'
  let candidates=[],via='SEC submissions'
  const raw=await read('https://data.sec.gov/submissions/CIK'+String(cik).padStart(10,'0')+'.json',100000)
  if(raw.includes('L0: {')){
    const j=JSON.parse(raw.split('L0: ')[1])
    check(Number(j.cik)===cik&&j.tickers.includes(symbol),'ticker mismatch')
    const r=j.filings.recent
    const i=r.form.findIndex((f,k)=>/^10-[KQ](\/A)?$/.test(f)&&r.filingDate[k]<day)
    if(i>=0&&r.form[i]==='10-Q')candidates.push(base+r.accessionNumber[i].replaceAll('-','')+'/'+r.primaryDocument[i])
    if(i>=0&&r.form[i].endsWith('/A'))throw Error('review amendment')
  }
  if(!candidates.length){
    via='SEC archive search'
    const year=day.slice(0,4)
    const query='site:sec.gov/Archives/edgar/data/'+cik+'/ '+symbol+' latest 10-Q quarterly revenue or fourth quarter earnings results '+year+' before:'+day
    const prior=new Date(day)
    prior.setUTCDate(1)
    prior.setUTCMonth(prior.getUTCMonth()-3)
    const period=prior.toISOString().slice(0,7).replace('-','')
    const narrow='site:sec.gov/Archives/edgar/data/'+cik+'/ '+symbol+' 10-Q '+symbol.toLowerCase()+'-'+period+' revenue'
    const result=(await Promise.all([search(query),search(narrow)])).join('\n')
    const urls=[...new Set(result.match(/https:\/\/www\.sec\.gov\/Archives\/edgar\/data\/\d+\/\d+\/[\w.-]+\.htm\b/g)||[])]
    candidates=urls.filter(u=>u.startsWith(base)&&(/-20\d{6}\.htm$/.test(u)||/q4.*(?:earn|991)/i.test(u)))
  }
  // Read the newest accession first even when search returns last year's exhibit first.
  candidates.sort((a,b)=>b.split('/')[7].slice(10).localeCompare(a.split('/')[7].slice(10)))
  const facts=[]
  for(const url of candidates.slice(0,5)){
    if(!url.startsWith(base)||!/^\d{18}\/[\w.-]+\.htm$/.test(url.slice(base.length)))continue
    const acc=url.split('/')[7]
    const idx=base+acc+'/'+acc.replace(/(.{10})(..)(.*)/,'$1-$2-$3')+'-index.htm'
    const index=await read(idx,3000)
    if(!index.includes('†'+url.split('/').pop()+'】'))continue
    const doc=await read(url,32000)
    try{facts.push(decode(cik,url,index,doc,day))}catch(e){
      if(via==='SEC submissions')throw e
    }
  }
  facts.sort((a,b)=>b.period.localeCompare(a.period)||b.filed.localeCompare(a.filed))
  check(facts.length,'no verified quarter for '+symbol)
  return {fact:facts[0],via}
}
