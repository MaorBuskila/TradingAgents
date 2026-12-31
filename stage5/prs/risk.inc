import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

if (!process.env.RISK_BUILD) throw Error('Set RISK_BUILD to the compiled upstream project root.');
const { riskOf, relativeOf } = await import(pathToFileURL(resolve(process.env.RISK_BUILD, 'dist/compute/risk.js')).href);

function series(price, n = 80, label = 'asset') {
  const dates = Array.from({ length: n + 1 }, (_, i) =>
    new Date(Date.UTC(2024, 0, i + 1)).toISOString().slice(0, 10));
  return { label, dates, values: dates.map((_, i) => price(i)), perYear: 252 };
}

test('declining geometric path at the 20-return boundary has no Sharpe, even with excess returns', () => {
  for (const scale of [0.125, 731.25, 1e6]) {
    const path = series(i => scale * 0.997 ** i, 20);
    const result = riskOf(path, 3.75);
    assert.equal(result.volatility_pct, 0);
    assert.equal(result.sharpe, null);
    assert.ok(result.total_return_pct < 0);
    assert.ok(result.sortino < 0);
  }
});

test('one representable step around a flat price is numerical noise', () => {
  const flat = series(i => 1 + (i % 2) * Number.EPSILON);
  assert.equal(riskOf(flat, 2).sharpe, null);
  assert.match(relativeOf(series(i => 50 + i), flat).error, /returns do not vary/);
});

test('a genuine tiny move in an otherwise flat price still contributes to risk', () => {
  const jump = series(i => i < 40 ? 1 : 1 + 1e-11);
  // One nonzero return in n observations gives sample Sharpe sqrt(252 / n).
  assert.equal(riskOf(jump).sharpe, Number(Math.sqrt(252 / 80).toFixed(3)));
  assert.equal(relativeOf(jump, jump).beta, 1);
});

test('a constant negative active return has no information ratio', () => {
  function path(fee) {
    let close = 37;
    return series(i => i === 0 ? close : close *= 1 + (i % 5 - 2) / 100 - fee);
  }
  const result = relativeOf(path(0.0004), path(0));
  assert.equal(result.information_ratio, null);
  assert.equal(result.tracking_error_pct, 0);
  assert.equal(result.beta, 1);
});

test('too few returns and invalid prices still trigger the usual safeguards', () => {
  const short = riskOf(series(i => 7 + i % 2, 19));
  assert.equal(short.sharpe, null);
  assert.equal(short.volatility_pct, null);
  assert.ok('error' in riskOf(series(i => i === 30 ? 0 : 40)));
  assert.ok('error' in relativeOf(series(i => 10 + i, 59), series(i => 30 + i)));
});
