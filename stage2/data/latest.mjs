// No network or credentials here. read(url, hint) returns a rendered public page
// prefixed with "Title (URL)", or a parsed SEC submissions object. A missing
// feed (null) may use lookup(query) returning an EDGAR filing index URL.
import assert from 'node:assert/strict';
import {ciks,normalizeSnapshot} from '../data.mjs';

const metrics={NVDA:'Revenue',MSFT:'Total revenue',TSLA:'Total revenues',
  SOFI:'Total net revenue (GAAP)',XOM:'Sales and other operating revenue'};
const iso=s=>new Date(s+' UTC').toISOString().slice(0,10);
const date=s=>typeof s==='string' && /^\d{4}-\d{2}-\d{2}$/.test(s) &&
  Number.isFinite(Date.parse(s)) && new Date(s).toISOString().startsWith(s);
async function page(url,hint,read) {
  const rendered=await read(url,hint);
  assert(rendered?.split('\n')[0].endsWith('('+url+')'),'wrong observation URL');
  return rendered.replace(/^L\d+: */gm,'').replace(/【\d+†([^】]+)】/g,'$1');
}
function market(symbol,asOf,text) {
  assert(text.includes(': '+symbol+' ·') &&
    text.replace(/\s/g,'').includes('Date|Open|High|Low|Close|Adj.Close|Change|Volume'),'wrong market table');
  const close=text.match(/At close: ([A-Za-z]{3} \d{1,2}, \d{4})/)?.[1];
  assert(close && iso(close)<=asOf && Date.parse(asOf)-Date.parse(iso(close))<=4*86400000,'stale or unclosed market');
  const rows=text.split('\n').filter(l=>/^[A-Z][a-z]{2} \d{1,2}, \d{4}\s*\|/.test(l)).slice(0,50).map(line=>{
    const [day,o,h,l,c,,,v]=line.split('|').map(s=>s.trim().replaceAll(',',''));
    return [iso(day),+o,+h,+l,+c,+v];
  });
  assert(rows[0]?.[0]===iso(close),'wrong closing date');
  return rows.reverse();
}
export function selectQuarter(symbol,day,feed) {
  assert(Number(feed.cik)===ciks[symbol] && feed.tickers.includes(symbol),'SEC issuer mismatch');
  const r=feed.filings.recent;
  const candidates=r.form.flatMap((form,i)=>form==='10-Q'?[{
    accession:r.accessionNumber[i], period:r.reportDate[i], filed:r.filingDate[i],
    document:r.primaryDocument[i]}]:[]);
  assert(candidates.every(x=>date(x.period)&&date(x.filed)&&x.period<x.filed),'invalid filing dates');
  const selected=candidates.filter(x=>x.filed<day).sort((a,b)=>
    b.period.localeCompare(a.period)||b.filed.localeCompare(a.filed))[0];
  assert(selected,'no eligible quarterly filing');
  return selected;
}
async function discover(symbol,day,read,lookup) {
  const cik=ciks[symbol], directory='https://www.sec.gov/Archives/edgar/data/'+cik+'/';
  const feedUrl='https://data.sec.gov/submissions/CIK'+String(cik).padStart(10,'0')+'.json';
  const feed=await read(feedUrl,'filings.recent');
  let selected, discovery=feedUrl;
  if(feed!=null) selected=selectQuarter(symbol,day,feed);
  else {
    assert(lookup,'SEC submissions unavailable');
    discovery='https://stockanalysis.com/filings/'+symbol+'/';
    const catalog=await page(discovery,'Quarterly report',read);
    const filed=[...catalog.matchAll(/Quarterly report ([A-Za-z]{3} \d{1,2}, \d{4})/g)]
      .map(m=>iso(m[1])).filter(d=>d<day).sort().at(-1);
    assert(filed,'no catalog filing');
    const candidate=await lookup('site:sec.gov/Archives/edgar/data/'+cik+' "Filing Date" "10-Q" "'+filed+'" '+symbol);
    const accession=candidate.match(/\/(\d{10}-\d{2}-\d{6})-index\.html?$/)?.[1];
    assert(candidate.startsWith(directory+accession?.replaceAll('-','')+'/') && accession,'wrong index candidate');
    selected={accession,filed};
  }
  const {accession,filed}=selected;
  assert(/^\d{10}-\d{2}-\d{6}$/.test(accession),'bad accession');
  const base=directory+accession.replaceAll('-','')+'/';
  const index=base+accession+'-index.htm';
  const info=await page(index,'Filing Date',read);
  const period=info.match(/Period of Report\s+(\S+)/)?.[1];
  assert(date(period) && period<filed && filed<day && info.includes('Form 10-Q') &&
    info.includes('SEC Accession No. '+accession) && info.match(/Filing Date\s+(\S+)/)?.[1]===filed,'invalid SEC index');
  const document=symbol.toLowerCase()+'-'+period.replaceAll('-','')+'.htm';
  assert(info.includes(document) && (!feed || (selected.document===document && selected.period===period)),
    'filing document mismatch');
  return {url:base+document,period,filed,index,discovery};
}
function quarterly(text,metric,period) {
  const lines=text.split('\n'), year=Number(period.slice(0,4));
  const month=new Date(period).toLocaleDateString('en-US',{month:'short',timeZone:'UTC'});
  const day=Number(period.slice(-2));
  for(let i=0;i<lines.length;i++){
    const cells=lines[i].split('|').map(s=>s.trim());
    if(cells[0]!==metric) continue;
    const header=lines.slice(Math.max(i-17,0),i).join(' ');
    const three=header.split(/Three Months Ended/i).at(-1);
    if(three===header || !new RegExp(month+'[a-z]*\\s+'+day+',').test(three) ||
      !new RegExp(year+'\\D+(?:[A-Za-z]+\\s+\\d+,\\s*)?'+(year-1)).test(three)) continue;
    const units=[...header.matchAll(/\b(millions|thousands)\b/ig)].at(-1)?.[1].toLowerCase();
    assert(units,'missing reporting units');
    const scale=units==='millions'?1e6:1e3;
    const values=cells.slice(1).filter(s=>/^\d{1,3}(,\d{3})+$/.test(s)).map(s=>Number(s.replaceAll(',',''))*scale);
    assert(values.length>=2,'missing comparative');
    return {metric,unit:'USD',value:values[0],priorYearValue:values[1]};
  }
  throw Error('no matching three-month revenue row');
}
export async function refreshLatest(symbol,asOf,read,lookup) {
  assert(typeof symbol==='string' && Object.hasOwn(ciks,symbol) && date(asOf),'invalid latest request');
  const source='https://stockanalysis.com/stocks/'+symbol.toLowerCase()+'/history/';
  const rows=market(symbol,asOf,await page(source,'Historical Data',read));
  const day=rows.at(-1)[0];
  const meta=await discover(symbol,day,read,lookup);
  const metric=metrics[symbol];
  const table=await page(meta.url,metric+' with three-month column headers and units',read);
  const filing={...meta,form:'10-Q',...quarterly(table,metric,meta.period)};
  const result=normalizeSnapshot(symbol,{symbol,day,source,rows,filing,currency:'USD',basis:'unadjusted-close'},day);
  result.limitations[0]='Public-source snapshot, 50 sessions. Published closes reflect splits and exclude dividends. Volume may be revised.';
  if(meta.discovery.includes('stockanalysis.com')) result.limitations.push('Filing date discovered via public catalog and confirmed through SEC index.');
  return result;
}
