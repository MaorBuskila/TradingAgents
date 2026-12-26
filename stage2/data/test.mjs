import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {ciks,loadData,normalizeSnapshot} from '../data.mjs';

const read = () => JSON.parse(readFileSync(new URL('SOFI.json',import.meta.url),'utf8'));
const days = loadData('NVDA').bars.map(b=>b.day);
for (const symbol of Object.keys(ciks)) {
  test(symbol+' has a common 50-day window and a published filing',()=>{
    const a=loadData(symbol);
    assert.deepEqual(a.bars.map(b=>b.day),days);
    assert.equal(a.bars.length,50);
    assert.equal(a.day,'2026-12-24');
    assert(a.filing.filed<a.day);
    assert.equal(a.symbol,symbol);
    assert.equal(a.source,'https://stockanalysis.com/stocks/'+symbol.toLowerCase()+'/history/');
  });
}
for(const [label,mutate] of Object.entries({
  mixedSymbol:x=>x.symbol='NVDA',
  mixedIssuer:x=>x.filing.url=x.filing.url.replace('/1818874/','/789019/'),
  future:x=>x.filing.filed='2026-12-25',
  sameDayUnknownTime:x=>x.filing.filed=x.day,
  wrongPeriod:x=>x.filing.period='2026-07-31',
  missingPrice:x=>x.rows.shift(),
  duplicate:x=>x.rows[2]=x.rows[1],
  brokenRange:x=>x.rows[2][3]=1e9,
  invalidVolume:x=>x.rows[2][5]=0,
  badUnit:x=>x.filing.unit='EUR',
  wrongProvider:x=>x.source='https://example.org/',
  stale:x=>x.day='2026-12-23'
})) {
  test('reject '+label,()=>{
    const x=read();
    mutate(x);
    assert.throws(()=>normalizeSnapshot('SOFI',x,'2026-12-24'),assert.AssertionError);
  });
}
test('unsupported keys cannot resolve files',()=>{
  for(const s of ['../NVDA','constructor','__proto__', ['SOFI']]) assert.throws(()=>loadData(s),/unsupported ticker/);
});

import {refreshHistorical} from './refresh.mjs';
function host(change=x=>x) {
  const {source,filing:f,rows}=read();
  const lines=rows.reverse().map(([d,o,h,l,c,v])=>[
    new Date(d).toLocaleDateString('en-US',{year:'numeric',month:'short',day:'numeric',timeZone:'UTC'}),
    o,h,l,c,c,'-',v
  ].join(' | '));
  return url=>change('Page ('+url+')\n'+(url===source?
    'NASDAQ: SOFI · USD\nAt close: Dec 24, 2026\nDate|Open|High|Low|Close|Adj.Close|Change|Volume\n'+lines.join('\n'):
    url===f.url?'Total net revenue (GAAP) | $ | 1,385,099 | $ | 961,600':
    'Form 10-Q\nFiling Date\n2026-11-05\nPeriod of Report\n2026-09-30\nsofi-20260930.htm'));
}
test('SOFI historical host replay agrees with fixture',async()=>{
  assert.deepEqual(await refreshHistorical('SOFI','2026-12-24',host()),loadData('SOFI'));
});
for(const bad of ['1818874','1,385,099','2026-11-05','At close:']){
  test('reject changed observation '+bad,async()=>{
    await assert.rejects(refreshHistorical('SOFI','2026-12-24',host(x=>x.replace(bad,'changed'))),
      assert.AssertionError);
  });
}
