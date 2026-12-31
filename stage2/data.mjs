// Frozen public replay inputs. Price rows are [day, open, high, low, close, volume].
// "Close" excludes dividend adjustments. The provider adjusts historical prices for splits.
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';

export const ciks = Object.freeze({NVDA:1045810, MSFT:789019, SOFI:1818874, TSLA:1318605, XOM:2115436});
const digests = Object.freeze({
  MSFT:'f20cf077d6b76a923d70b52d51fd528ec692db249e034e8e939048e87bd2d8e7',
  NVDA:'55c111b0ff79799235cf5b95f85fd4a5ca509036e0c4475049f9e12934987759',
  SOFI:'af8f4258c926c676f68076f654d283e67ea30da440a7ef94b5fba2066f05fbf7',
  TSLA:'47e3940dc2507290b7fd8cb930d173a5dc5926bbfdfd55a52c180b0cd499f560',
  XOM:'d0305013bac1f856dbcf516aa6a0ebb03d754bb171d9185d01a25c6276ca662b'
});

function validDay(s) {
  return /^\d{4}-\d\d-\d\d$/.test(s) && Number.isFinite(Date.parse(s)) &&
    new Date(s).toISOString().slice(0,10) === s;
}

export function normalizeSnapshot(symbol, snapshot, cutoff) {
  assert(typeof symbol === 'string' && Object.hasOwn(ciks,symbol), 'unsupported ticker');
  const {day,source,basis,currency,filing,rows} = snapshot;
  assert(snapshot.symbol === symbol && validDay(day) && validDay(cutoff) && day === cutoff, 'wrong snapshot');
  assert(source === 'https://stockanalysis.com/stocks/'+symbol.toLowerCase()+'/history/' &&
    currency === 'USD' && basis === 'unadjusted-close', 'wrong price provenance');
  assert(validDay(filing.period) && validDay(filing.filed) && filing.period < filing.filed &&
    filing.filed < day, 'filing unavailable at cutoff');
  assert(filing.form === '10-Q' && filing.unit === 'USD' && typeof filing.metric === 'string' &&
    filing.metric.trim() && [filing.value,filing.priorYearValue].every(n=>Number.isSafeInteger(n)&&n>0),
    'invalid quarterly metric');
  const cik = ciks[symbol];
  const directory = 'https://www.sec.gov/Archives/edgar/data/'+cik+'/';
  assert(filing.url.startsWith(directory) &&
    /^\d{18}\/[a-z]+-\d{8}\.htm$/.test(filing.url.slice(directory.length)) &&
    filing.url.endsWith('/'+symbol.toLowerCase()+'-'+filing.period.replaceAll('-','')+'.htm'), 'wrong SEC issuer or period');
  assert(Array.isArray(rows) && rows.length === 50 && rows.at(-1)[0] === day, 'incomplete history');
  const bars = rows.map(([day,open,high,low,close,volume],i)=>{
    assert(validDay(day) && ![0,6].includes(new Date(day).getUTCDay()) &&
      (!i || rows[i-1][0] < day), 'invalid or duplicate trading day');
    assert([open,high,low,close].every(n=>Number.isFinite(n)&&n>0) &&
      high>=Math.max(open,close) && low<=Math.min(open,close) &&
      Number.isSafeInteger(volume) && volume>0, 'invalid OHLCV');
    return {day,open,high,low,close,volume};
  });
  const limitations = [
    'Historical replay, 50 sessions. Published closes reflect splits and exclude dividends. Volume may be revised.',
    'One quarterly 10-Q metric with its year-earlier comparator. Metrics vary across issuers.'
  ];
  return {symbol,day,source,basis,currency,bars,filing:{...filing},limitations};
}

export function loadData(symbol) {
  assert(typeof symbol === 'string' && Object.hasOwn(digests,symbol), 'unsupported ticker');
  const raw = readFileSync(new URL('./data/'+symbol+'.json',import.meta.url),'utf8').replaceAll('\r\n','\n');
  assert.equal(createHash('sha256').update(raw).digest('hex'),digests[symbol],'snapshot changed');
  return normalizeSnapshot(symbol,JSON.parse(raw),'2026-12-24');
}
