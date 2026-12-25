// Offline fixture checks. Optional SOFI_PERIOD_JSON names a local mapped
// StatementPeriod for FY2025 (period_end + lines), never a credential.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const { filing, public_comparison: comparison } =
  JSON.parse(readFileSync(new URL('./bank.json', import.meta.url), 'utf8'));
const [fy] = filing.periods;

function reconcile(period) {
  assert.equal(period.period_end, fy.end);
  const lines = period.lines.filter(l => l.line === 'Revenue');
  assert.equal(lines.length, 1, 'require one Revenue line');
  const [line] = lines;
  assert.equal(line.period_start, fy.start);
  assert.equal(line.unit, 'USD');
  assert.equal(line.value, fy.total_net_revenue);
  assert.ok(Array.isArray(line.sources) && line.sources.length, 'missing sources');
  for (const source of line.sources) {
    for (const key of ['accession', 'form', 'cik']) assert.equal(source[key], filing[key], key);
    assert.equal(source.predecessor, false);
    assert.equal(Date.parse(source.accepted_at), Date.parse(filing.accepted_at));
  }
}

test('SOFI SEC operations and contracts note reconcile in dollars', () => {
  assert.equal(filing.unit, 'USD');
  assert.equal(fy.total_net_revenue, 3613354000);
  for (const p of filing.periods) {
    assert.equal(p.contracts + p.other_noninterest, p.noninterest);
    assert.equal(p.net_interest + p.noninterest, p.total_net_revenue);
  }
});

test('public figures match rounded post-provision amounts only, accession unavailable', () => {
  assert.equal(comparison.accession, null);
  for (const p of filing.periods) {
    const displayed = comparison.annual[p.end];
    assert.notEqual(displayed, Math.round(p.total_net_revenue / comparison.scale_usd));
    assert.equal(displayed, Math.round((p.total_net_revenue - p.credit_loss_provision) / comparison.scale_usd));
  }
});

const { accession, form, cik, accepted_at } = filing;
const source = { accession, form, cik, accepted_at, predecessor: false };
const control = { line: 'Revenue', unit: 'USD', value: fy.total_net_revenue,
  period_start: fy.start, sources: [source] };
const period = (...lines) => ({ period_end: fy.end, lines });

test('synthetic control accepts exact FY2025, rejects unit, period and definition errors', () => {
  reconcile(period(control));
  assert.throws(() => reconcile(period(control, control)));
  assert.throws(() => reconcile({ ...period(control), period_end: '2024-12-31' }));
  for (const change of [{ unit: undefined }, { unit: 'EUR' }, { unit: 'USD thousands' },
    { value: fy.contracts }, { value: fy.total_net_revenue / 1000 }, { value: null },
    { value: fy.total_net_revenue - fy.credit_loss_provision }, { period_start: '2025-10-01' }]) {
    assert.throws(() => reconcile(period({ ...control, ...change })));
  }
});

test('synthetic control rejects missing, stale, mixed and predecessor provenance', () => {
  for (const sources of [undefined, [], [{}], [{ ...source, accession: 'wrong' }],
    [source, { ...source, cik: '0' }], [{ ...source, form: '10-Q' }],
    [{ ...source, accepted_at: '2025-01-01' }], [{ ...source, predecessor: true }]]) {
    assert.throws(() => reconcile(period({ ...control, sources })));
  }
});

test('operator-supplied FY2025 mapped period matches SEC filing',
  { skip: process.env.SOFI_PERIOD_JSON ? false : 'No Tauric capture, provider remains unverified' },
  () => reconcile(JSON.parse(readFileSync(process.env.SOFI_PERIOD_JSON, 'utf8'))));
