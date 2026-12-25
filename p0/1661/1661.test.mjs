// #1661 targeted a Python Alpha Vantage CSV path absent from the pinned TS engine.
// Run from the repository root after compiling upstream. Only the transport is simulated.
import assert from 'node:assert/strict';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
const dist = pathToFileURL(resolve(process.env.UPSTREAM || 'upstream', 'dist') + '/');
const { statementsTool } = await import(new URL('tools/statements.js', dist));
const { tauricProvider } = await import(new URL('data/tauric/provider.js', dist));

function fixture({ failLabels = false, empty = false } = {}) {
  const calls = [];
  const provider = tauricProvider({
    async statement(symbol, query) {
      calls.push({symbol, ...query});
      const annual = query.period_type === 'annual';
      if (failLabels && annual) throw Error('No fiscal calendar');
      const periods = annual
        ? [['2025-01-01', '2025-12-31', 987], ['2024-01-01', '2024-12-31', 876]]
        : [['2025-07-01', '2025-09-30', 123], ['2025-04-01', '2025-06-30', 234]];
      const start = query.cursor === 'more' ? 1 : 0;
      const data = empty ? [] : periods.slice(start, start + query.limit).map(([from, end, value]) => ({
        period_end: end,
        lines: [{line: 'Fixture amount', value, unit_as_filed: 'USD', period: {start: from},
          sources: [{accession: annual ? 'annual-doc' : 'quarter-doc', form: annual ? '10-K' : '10-Q', via: null}]}],
      }));
      return {instrument: null, registrants: [], data, next_cursor: !empty && start + data.length < periods.length ? 'more' : null};
    },
  });
  const tool = statementsTool({
    async statement(...args) {
      const data = await provider.capabilities.statements.statement(...args);
      return {data, source: provider.name, notes: [], after: []};
    },
  });
  async function run(input) {
    const args = tool.input.parse({symbol:'nvda', statement:'income_statement', ...input});
    const result = await tool.run(args, {signal: new AbortController().signal});
    const payload = tool.output.parse(result.payload);
    const shown = tool.render(payload, {id:'e4', room:10000}).join('\n');
    return {payload, shown, values: payload.periods.map(p => p.lines[0].value)};
  }
  return {calls, run};
}

for (const statement of ['income_statement', 'balance_sheet', 'cash_flow']) {
  test(statement + ' forwards annual frequency, one entry per requested period', async () => {
    const {calls, run} = fixture();
    const {payload, shown, values} = await run({statement, period_type:'annual', periods:2});
    assert.deepEqual(calls, [{symbol:'NVDA', statement, period_type:'annual', limit:2}]);
    assert.equal(payload.period_type, 'annual');
    assert.deepEqual(values, [987, 876]);
    assert.equal(shown.match(/Fixture amount/g)?.length, 2);
    assert.doesNotMatch(shown, /quarter-doc|123|234/);
  });
}

test('quarterly default and pagination use annual reads only for labels', async () => {
  const {calls, run} = fixture();
  const first = await run({periods:1});
  assert.equal(first.payload.next_cursor, 'more');
  const next = await run({periods:1, cursor:first.payload.next_cursor});
  assert.deepEqual([...first.values, ...next.values], [123, 234]);
  assert.equal(next.payload.next_cursor, null);
  assert.deepEqual(calls.map(c => [c.period_type, c.limit, c.cursor]), [
    ['quarterly',1,undefined], ['annual',3,undefined], ['quarterly',1,'more'], ['annual',3,undefined],
  ]);
  for (const page of [first, next]) {
    assert.equal(page.payload.period_type, 'quarterly');
    assert.match(page.shown, /quarter-doc/);
    assert.doesNotMatch(page.shown, /annual-doc|987|876/);
  }
});

test('missing fiscal labels leave quarterly amounts intact', async () => {
  const {run} = fixture({failLabels:true});
  assert.deepEqual((await run({period_type:'quarterly'})).values, [123, 234]);
});

test('empty quarter response performs no secondary fiscal lookup', async () => {
  const {calls, run} = fixture({empty:true});
  assert.deepEqual((await run({})).values, []);
  assert.equal(calls.length, 1);
});

test('bad frequency and excessive page size are rejected before I/O', async () => {
  const {calls, run} = fixture();
  await assert.rejects(run({period_type:'both'}), {name:'ZodError'});
  await assert.rejects(run({periods:4}), {name:'ZodError'});
  assert.deepEqual(calls, []);
});
