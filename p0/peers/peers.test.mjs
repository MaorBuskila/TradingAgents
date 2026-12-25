// SPDX-License-Identifier: Apache-2.0
// UPSTREAM=/path/to/d25ed9596a620534371509bad36966af32d732e0 node --test p0/peers/peers.test.mjs
// Node 24. No writes, network or provider credentials. The pinned source already has
// #1794's fix. #1807 additionally changes delegation.ts outside the scope of valuation.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { stripTypeScriptTypes } from 'node:module';
import assert from 'node:assert/strict';
import test from 'node:test';

function pinned(path, sha) {
  const bytes = readFileSync(join(process.env.UPSTREAM || 'upstream', 'src', path));
  assert.equal(createHash('sha1').update('blob ' + bytes.length + '\0').update(bytes).digest('hex'), sha, path);
  return bytes.toString();
}
const valuation = pinned('tools/valuation.ts', 'cfbc6e70f8a7811e6653a8389ba75c3bd62bd514');
const series = pinned('compute/series.ts', 'e3ac48b2d3d9b64cb752e4c8323fb9d8806d4037');
const tools = pinned('tools/tool-text.ts', '263788876d0cf2303a5f623d316bd7f3bd78f0c0');

// Run the original compsTool, symbol transforms and rounding. Stub schema builders,
// provenance and formatting only. This is a unit test, not full Zod or API validation.
const src = [
  series.match(/export function round\([\s\S]*?\n}/)[0],
  tools.match(/export const symbol = z[\s\S]*?;/)[0],
  valuation.slice(valuation.indexOf('const MULTIPLES =')),
].join('\n').replaceAll('export ', '');
const chain = {
  nullable() { return this; }, min() { return this; }, max() { return this; },
  regex() { return this; }, describe() { return this; },
  pipe(other) { return field(x => other.parse(this.parse(x))); },
  trim() { return this.transform(x => x.trim()); },
  transform(fn) { return field(x => fn(this.parse(x))); },
};
function field(parse = x => x) { return { ...chain, parse }; }
const z = {
  string: field, number: field,
  array: item => field(xs => xs.map(x => item.parse(x))),
  object: shape => field(x => Object.fromEntries(Object.entries(shape).map(([k, v]) => [k, v.parse(x[k])]))),
};
function compile(source) {
  const js = stripTypeScriptTypes(source);
  return Function('z', 'defineTool', 'message', 'provenanceOf', js + '\nreturn compsTool;')(z, x => x, () => '', () => ({}));
}
const current = compile(src);
// Recreate the old line only in memory to demonstrate that the test detects the bug.
const before = compile(src.replace('[...new Set([target, ...peers])]', '[target, ...peers.filter((peer) => peer !== target)]'));
async function compare(factory, peers) {
  const calls = [];
  const tool = factory({ async profile(name) {
    calls.push(name);
    if (name === 'FAIL') throw Error('unavailable');
    return { data: { pe_ratio: { AAPL: 20, MSFT: 30, GOOG: 10, NVDA: 50, LOSS: -1 }[name] }, source: 'fixture', after: [] };
  } });
  const args = tool.input.parse({symbol: 'aapl', peers});
  const {payload} = await tool.run(args, {signal: new AbortController().signal});
  return {calls, ...payload, row: payload.rows.find(r => r.target === 20)};
}
const repeated = ['msft', ' MSFT ', 'security:Msft'];
const outlier = ['MSFT', 'GOOG', 'NVDA', 'security:nvda', 'AAPL'];
test('pre-fix control falsely reaches the minimum and biases the median', async () => {
  assert.equal((await compare(before, repeated)).row.median, 30);
  assert.equal((await compare(before, outlier)).row.median, 40);
});
test('repeated aliases cannot meet the three-peer minimum', async () => {
  const {calls, peers, row} = await compare(current, repeated);
  assert.deepEqual(calls, ['AAPL', 'MSFT']);
  assert.deepEqual(peers, ['MSFT']);
  assert.equal(row.peers, 1);
  assert.equal(row.median, null);
  assert.equal(row.implied_change_pct, null);
});
test('duplicate outlier and target leave the median and implied change intact', async () => {
  const {calls, row} = await compare(current, outlier);
  assert.deepEqual(calls, ['AAPL', 'MSFT', 'GOOG', 'NVDA']);
  assert.equal(row.peers, 3);
  assert.equal(row.median, 30);
  assert.equal(row.implied_change_pct, 50);
});
test('missing profiles are fetched once and negative multiples stay excluded', async () => {
  const {calls, missing, row} = await compare(current, ['FAIL', 'fail', 'LOSS', 'GOOG', 'MSFT', 'security:aapl']);
  assert.deepEqual(calls, ['AAPL', 'FAIL', 'LOSS', 'GOOG', 'MSFT']);
  assert.deepEqual(missing, ['FAIL: unavailable']);
  assert.equal(row.peers, 2);
  assert.equal(row.median, null);
});
