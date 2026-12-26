import test from 'node:test';
import assert from 'node:assert/strict';
import {loadData} from '../data.mjs';
import {refreshLatest,selectQuarter} from './latest.mjs';

// Unsorted historical SEC submissions slice. Prices and statements below
// simulate rendered host pages for the offline adapter test.
const feed={cik:'0001818874',tickers:['SOFI'],filings:{recent:{
  form:['10-Q','10-Q'],accessionNumber:['0001818874-26-000054','0001818874-26-000070'],
  reportDate:['2026-06-30','2026-09-30'],filingDate:['2026-08-06','2026-11-05'],
  primaryDocument:['sofi-20260630.htm','sofi-20260930.htm']
}}};
test('quarter rollover excludes same-day information and selects the newest published period',()=>{
  assert.equal(selectQuarter('SOFI','2026-11-05',feed).period,'2026-06-30');
  assert.equal(selectQuarter('SOFI','2026-11-06',feed).period,'2026-09-30');
  assert.throws(()=>selectQuarter('MSFT','2026-11-06',feed),/issuer/);
  assert.throws(()=>selectQuarter('SOFI','2026-08-06',feed),/eligible/);
});
const data=loadData('SOFI');
const accession='0001818874-26-000070';
const index=data.filing.url.replace('sofi-20260930.htm',accession+'-index.htm');
const headers='Date|Open|High|Low|Close|Adj.Close|Change|Volume';
function driver({revise=x=>x,roll=false,fallback=false}={}) {
  const prices=[...data.bars].reverse();
  if(roll) prices.unshift({...prices[0],day:'2026-12-28',close:13.45});
  const show=day=>new Date(day).toLocaleDateString('en-US',{year:'numeric',month:'short',day:'numeric',timeZone:'UTC'});
  const rows=prices.map(b=>[show(b.day),b.open,b.high,b.low,b.close,b.close,'-',b.volume].join('|'));
  const pages={
    [data.source]:['NASDAQ: SOFI · USD','At close: '+show(prices[0].day),headers,...rows],
    [index]:['Form 10-Q','SEC Accession No. '+accession,'Filing Date','2026-11-05','Period of Report','2026-09-30','sofi-20260930.htm'],
    [data.filing.url]:['Three Months Ended September 30,','($ in thousands) |2026|2025','Total net revenue (GAAP)|1,385,099|961,600'],
    'https://stockanalysis.com/filings/SOFI/':['Quarterly report Nov 5, 2026']
  };
  return url=>url.startsWith('https://data.sec.gov/')?(fallback?null:feed):
    revise('Page ('+url+')\n'+pages[url].join('\n'));
}
test('market advance drops exactly the oldest bar',async()=>{
  const x=await refreshLatest('SOFI','2026-12-28',driver({roll:true}));
  assert.equal(x.bars.length,50);
  assert.deepEqual(x.bars.slice(0,-1),data.bars.slice(1));
  assert.equal(x.day,'2026-12-28');
  assert.equal(x.bars.at(-1).close,13.45);
  assert.equal(x.filing.value,data.filing.value);
});
test('catalog fallback requires SEC index and primary document',async()=>{
  const x=await refreshLatest('SOFI','2026-12-26',driver({fallback:true}),()=>index);
  assert.equal(x.filing.priorYearValue,data.filing.priorYearValue);
  await assert.rejects(refreshLatest('SOFI','2026-12-26',driver({fallback:true}),()=>index.replace('/1818874/','/12/')),/candidate/);
});
for(const bad of ['Three Months Ended','2026|2025','thousands','At close:','sofi-20260930.htm','2026-11-05']){
  test('reject incompatible source: '+bad,async()=>{
    await assert.rejects(refreshLatest('SOFI','2026-12-26',driver({revise:s=>s.replaceAll(bad,'invalid')})));
  });
}
test('reject stale and future market snapshots',async()=>{
  for(const d of ['2026-12-23','2026-12-30']) await assert.rejects(refreshLatest('SOFI',d,driver()),/stale/);
});
