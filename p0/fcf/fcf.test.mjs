// SPDX-License-Identifier: Apache-2.0
// Node 24: UPSTREAM=/path/to/d25ed9596a620534371509bad36966af32d732e0 node --test p0/fcf/fcf.test.mjs
// #1694 targets Python yfinance. This TypeScript baseline exposes no Yahoo
// fundamentals. Exercise its actual DCF handler and calculator instead.
// Offline unit scope: prevalidated synthetic inputs, no schema or network tests.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { stripTypeScriptTypes } from 'node:module';
import assert from 'node:assert/strict';
import test from 'node:test';

function source(file, sha) {
  const bytes = readFileSync(join(process.env.UPSTREAM || 'upstream', 'src', file));
  assert.equal(createHash('sha1').update('blob ' + bytes.length + '\0').update(bytes).digest('hex'), sha, file);
  return bytes.toString();
}
const tool = source('tools/valuation.ts', 'cfbc6e70f8a7811e6653a8389ba75c3bd62bd514');
const math = source('compute/valuation.ts', '6a7311751127664c22ffb448d516de76017807a8');
const series = source('compute/series.ts', 'e3ac48b2d3d9b64cb752e4c8323fb9d8806d4037');
const yahoo = source('data/yahoo/provider.ts', 'ccfaaa6e9462a1bfa686284d982027fd105ec3d1');
const js = ts => stripTypeScriptTypes(ts.replaceAll('export ', ''));

test('Yahoo publishes only price capabilities, never a fundamentals overview', () => {
  const factory = yahoo.slice(yahoo.indexOf('export function yahooProvider'), yahoo.indexOf('function defaultClient'));
  const provider = Function('NAME', js(factory) + '\nreturn yahooProvider({client:{}});')('Yahoo');
  assert.deepEqual(Object.keys(provider.capabilities).sort(), ['priceHistory', 'quotes']);
});

// Extract the handler without instantiating the surrounding Zod tool schemas.
const code = [
  series.match(/export function round\([\s\S]*?\n}/)[0],
  math.slice(math.indexOf('export type Wacc =')),
  tool.slice(tool.indexOf('const LINES ='), tool.indexOf('export function dcfTool')),
  'const handler = {',
  tool.slice(tool.indexOf('async run(input)'), tool.indexOf('render(answer)')),
  '};',
].join('\n');
const schema = {safeParse: data => ({success: true, data})};
const run = Function('PROFILE', 'STATEMENT', 'ToolRefusalError', 'amount', 'displayNumber',
  js(code) + '\nreturn handler.run;')(schema, schema, Error, String, String);
const op = 'Net Cash from Operating Activities';
const cap = 'Payments to Acquire PP&E';
const interest = 'Interest Paid, Excluding Capitalized Interest, Operating Activities';
const assess = async (fields, options = {}, period_type = 'annual') => {
  const lines = Object.entries(fields).map(([line, value]) => ({line, value, unit: 'USD'}));
  const {payload} = await run({
    profile: {currency: 'USD', facts: {market_cap: 1000, total_debt: 100, freeCashflow: 17}},
    cash_flow: {statement: 'cash_flow', period_type, periods: [{end:'2025-12-31', lines}]},
    stages: [{years: 1, growth_pct: 0}], discount: {rate_pct: 10},
    terminal_growth_pct: 2, net_debt: 0, mid_year: false, ...options,
  });
  return payload;
};
test('both capex signs yield statement FCF, never a profile freeCashflow field', async () => {
  for (const amount of [25, -25]) {
    const result = await assess({[op]: 120, [cap]: amount});
    assert.equal(result.dcf.flows[0].flow, 95);
    assert.match(result.inputs[0].from, /annual cash flow 2025-12-31/);
    assert.ok(result.notes.some(note => note.includes('levered')));
  }
});
test('missing statement figures cannot fall back to the profile number', async () => {
  await assert.rejects(assess({[op]: 120, [cap]: null}), /lacks capital expenditure/);
  await assert.rejects(assess({[cap]: -25}), /lacks operating cash flow/);
});
test('a single quarter is explicitly flagged, no automatic TTM claim', async () => {
  const result = await assess({[op]: 35, [cap]: 5}, {}, 'quarterly');
  assert.ok(result.notes.some(note => note.includes("one quarter's flow")));
  assert.match(result.inputs[0].from, /quarterly cash flow/);
});
test('WACC converts to firm cash flow using after-tax interest once', async () => {
  const discount = {risk_free_pct: 3, beta: 1, equity_risk_premium_pct: 6, cost_of_debt_pct: 4, tax_rate_pct: 20};
  const result = await assess({[op]: 120, [cap]: -25, [interest]: -10}, {discount});
  assert.equal(result.dcf.flows[0].flow, 103);
  assert.equal(result.inputs.find(i => i.name.includes('after-tax interest')).value, 8);
});
test('direct base is separately attributed and conflicting currencies are rejected', async () => {
  const result = await assess({}, {base_fcf: 111});
  assert.equal(result.dcf.flows[0].flow, 111);
  assert.equal(result.inputs[0].from, 'given');
  await assert.rejects(assess({[op]: 120, [cap]: -25},
    {profile: {currency: 'USD', facts: {financial_currency: 'EUR'}}}), /reports in EUR/);
});
