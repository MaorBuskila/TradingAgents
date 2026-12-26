import {documents} from './fallback.mjs'
export const companyFactsUrl='https://data.sec.gov/api/xbrl/companyfacts/CIK0001045810.json'
const DAY=86400000
const check=(ok,msg)=>{if(!ok)throw Error(msg)}
const validDay=d=>typeof d==='string'&&/^\d{4}-\d\d-\d\d$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d

// Restrict lookup to the NVDA naming pattern. Unexpected names require a new adapter.
export function filingUrl(accession,period){
 check(typeof accession==='string'&&/^0001045810-\d{2}-\d{6}$/.test(accession)&&validDay(period),'invalid SEC identity')
 return 'https://www.sec.gov/Archives/edgar/data/1045810/'+accession.replaceAll('-','')+'/nvda-'+period.replaceAll('-','')+'.htm'
}

// Date-only facts have no reliable intraday publication time. Exclude the cutoff day.
export function selectFiling(data,asOf,baseline){
 check(validDay(asOf.slice(0,10))&&Number(data?.cik)===1045810,'SEC issuer mismatch')
 const facts=data.facts['us-gaap']
 const rows=name=>(facts[name]?.units?.USD??[]).filter(r=>r.form==='10-Q'&&validDay(r.filed)&&r.filed<asOf.slice(0,10)&&validDay(r.start)&&validDay(r.end)&&r.end<=r.filed&&
    /^0001045810-\d{2}-\d{6}$/.test(r.accn)&&Number.isSafeInteger(r.val)&&
    Date.parse(r.end)-Date.parse(r.start)>=80*DAY&&Date.parse(r.end)-Date.parse(r.start)<101*DAY)
 const rev=rows('Revenues').concat(rows('RevenueFromContractWithCustomerExcludingAssessedTax')).sort((a,b)=>b.end.localeCompare(a.end)||b.filed.localeCompare(a.filed))
 const r=rev[0],same=x=>x.filed===r.filed&&x.accn===r.accn&&x.start===r.start&&x.end===r.end
 check(r&&(!baseline||r.end>=baseline.period)&&r.val>0&&rev.filter(same).every(x=>x.val===r.val),'SEC revenue unavailable')
 check(rev.every(x=>x.end!==r.end||x.filed!==r.filed||same(x)),'ambiguous SEC filing')
 const incomes=rows('NetIncomeLoss').filter(same)
 check(incomes.length===1,'SEC income period mismatch')
 const base=baseline,sameReport=base?.url.includes(r.accn.replaceAll('-',''))
 if(sameReport)check(base.period===r.end&&base.date===r.filed&&base.usd_millions.revenue===r.val/1e6&&base.usd_millions.net_income===incomes[0].val/1e6,'SEC conflict')
 return {title:'SEC · NVDA 10-Q',url:companyFactsUrl,documentUrl:filingUrl(r.accn,r.end),date:r.filed,period:r.end,accession:r.accn,
    usd_millions:{revenue:r.val/1e6,net_income:incomes[0].val/1e6},
    note:'רווח נקי והכנסות לרבעון בדולרים במיליונים.'}
}

// Never validate an old proof against secArchive when the worker has selected a newer filing.
export function verifyFiling(sources,w){
 const report=sources.sec
 const accession=report.accession??(report.url===documents.publicReport?'0001045810-26-000101':null)
 const url=filingUrl(accession,report.period)
 check(validDay(report.date)&&report.period<=report.date&&report.date<w.retrievedAt.slice(0,10),'host filing cutoff')
 check((report.url===companyFactsUrl||report.url===url)&&(!('documentUrl' in report)||report.documentUrl===url)&&w.filing===url,'host filing URL')
 const legacy=url===documents.publicReport
 check((legacy&&w.accession===undefined||w.accession===accession)&&(legacy&&w.period===undefined||w.period===report.period),'host filing identity')
 check(Number.isFinite(w.revenue)&&w.revenue>0&&Number.isFinite(w.income)&&w.revenue===report.usd_millions.revenue&&w.income===report.usd_millions.net_income,'host filing mismatch')
 return {...report,accession,documentUrl:url}
}
