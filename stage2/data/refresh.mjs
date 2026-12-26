// Explicit host only. read(url, hint) supplies a rendered public page as
// "Title (URL)\n..." with pipe-separated table cells and optional L123: prefixes.
// Reconfirm the pinned historical quarter. Never silently select a new filing.
import assert from 'node:assert/strict';
import {loadData,normalizeSnapshot} from '../data.mjs';

export async function refreshHistorical(symbol, cutoff, read) {
  const {source,filing:f,basis,currency}=loadData(symbol);
  const index=f.url.replace(/(\d{10})(\d{2})(\d{6})\/[^/]+$/, '$1$2$3/$1-$2-$3-index.htm');
  async function page(url,hint) {
    const rendered=await read(url,hint);
    assert(rendered.split('\n')[0].endsWith('('+url+')'),'wrong host observation URL');
    return rendered.replace(/^L\d+: */gm,'').replace(/【\d+†([^】]+)】/g,'$1');
  }
  const prices=await page(source,'Historical Data');
  assert(prices.includes(': '+symbol+' ·') && prices.includes('At close:') &&
    prices.replace(/\s/g,'').includes('Date|Open|High|Low|Close|Adj.Close|Change|Volume'),'unexpected market table');
  const rows=prices.split('\n').filter(l=>/^[A-Z][a-z]{2} \d{1,2}, \d{4}\s*\|/.test(l)).map(line=>{
    const [date,o,h,l,c,,,v]=line.split('|').map(s=>s.trim());
    return [new Date(date+' UTC').toISOString().slice(0,10),+o,+h,+l,+c,Number(v.replaceAll(',',''))];
  }).filter(([day])=>day<=cutoff).slice(0,50).reverse();
  const info=await page(index,'Filing Date');
  assert(info.includes('Form 10-Q') && info.includes(f.url.split('/').at(-1)) &&
    info.match(/Filing Date\s+(\S+)/)?.[1]===f.filed &&
    info.match(/Period of Report\s+(\S+)/)?.[1]===f.period,'SEC filing changed');
  const table=await page(f.url,f.metric);
  const scale=f.metric==='Total net revenue (GAAP)' ? 1000 : 1000000;
  assert(table.split('\n').some(line=>{
    const cells=line.split('|').map(s=>s.trim());
    const values=cells.slice(1).filter(s=>/^\d{1,3}(,\d{3})+$/.test(s)).map(s=>Number(s.replaceAll(',',''))*scale);
    return cells[0]===f.metric && values[0]===f.value && values[1]===f.priorYearValue;
  }),'SEC quarterly facts changed');
  return normalizeSnapshot(symbol,{symbol,day:cutoff,source,basis,currency,filing:f,rows},cutoff);
}
