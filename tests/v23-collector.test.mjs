import { test } from 'node:test';
import assert from 'node:assert/strict';
import { collectDay, credentialStatus } from '../worker/v23/collector.mjs';
import { DAYS, SYMBOLS, windowFor } from '../worker/v23/store.mjs';

const day = DAYS[0];
const late = windowFor(day, 'late').start;
const env = {
  V23_PILOT_ENABLED: '1', V23_ALPACA_AUTHORIZED: '1', V23_MASSIVE_AUTHORIZED: '1',
  APCA_API_KEY_ID: 'unit-id', APCA_API_SECRET_KEY: 'unit-apca-secret', MASSIVE_API_KEY: 'unit-massive-secret',
};
const bar = { o: 20, h: 23, l: 19, c: 22, v: 11, t: day + 'T05:00:00Z' };
const grouped = { T: 'NVDA', ...bar, t: late - 15 * 60_000, v: 25.25 };

function run(fetchImpl, options = {}) {
  return collectDay(env, 'alpaca', day, 'early',
    { clock: () => windowFor(day, 'early').start, fetchImpl, ...options });
}

test('explicit opt-in and secret names only', async () => {
  const flags = credentialStatus({ ...env, V23_PILOT_ENABLED: '0', APCA_API_KEY_ID: '\n' });
  assert.equal(flags.massive.ready, false);
  assert.deepEqual(flags.alpaca.missing, ['APCA_API_KEY_ID']);
  assert.doesNotMatch(JSON.stringify(flags), /unit-/);
  for (const key of Object.keys(env)) {
    const { response } = await collectDay({ ...env, [key]: undefined },
      key.includes('MASSIVE') ? 'massive' : 'alpaca', day, 'late', { clock: () => late });
    assert.equal(response.requests, 0, key);
    assert.equal(response.status, 'blocked');
    assert.doesNotMatch(JSON.stringify(response), /unit-/);
  }
});

test('SIP daily controls, exact winter half day, pagination and secret isolation', async () => {
  const hits = [];
  const { response } = await run(async (url, init) => {
    hits.push({ url, init });
    return Response.json(hits.length === 1 ?
      { bars: { AAPL: [bar] }, next_page_token: 'one/a=b+' } : { bars: { NVDA: [bar] } });
  });
  assert.equal(response.requests, 2);
  assert.equal(response.status, 'partial');
  assert.deepEqual(response.bars.map(b => b.symbol), ['NVDA', 'AAPL']);
  for (const entry of hits) {
    const url = new URL(entry.url);
    assert.equal(url.origin + url.pathname, 'https://data.alpaca.markets/v2/stocks/bars');
    assert.doesNotMatch(url.href, /unit-/);
    assert.equal(entry.init.headers['APCA-API-SECRET-KEY'], env.APCA_API_SECRET_KEY);
    assert.equal(entry.init.headers.Authorization, undefined);
    assert.equal(entry.init.redirect, 'manual');
    for (const [key, value] of Object.entries({
      symbols: SYMBOLS.join(','), feed: 'sip', adjustment: 'raw', timeframe: '1Day', asof: '-',
      end: day + 'T18:00:00.000Z', start: day + 'T00:00:00-05:00',
    })) assert.equal(url.searchParams.get(key), value);
  }
  assert.equal(new URL(hits[1].url).searchParams.get('page_token'), 'one/a=b+');
  assert.equal(response.bars[0].volume_scope, 'sip_daily');
  assert.doesNotMatch(JSON.stringify(response), /unit-/);
});

test('Massive NY date, fractional volume, exact host and header', async () => {
  let hit;
  const { response } = await collectDay(env, 'massive', day, 'late', {
    clock: () => late, fetchImpl: async (url, init) => {
      hit = { url, init };
      return Response.json({ adjusted: false, status: 'OK', resultsCount: 2,
        results: [grouped, { T: 'OTHER' }] });
    },
  });
  assert.equal(hit.url, 'https://api.massive.com/v2/aggs/grouped/locale/us/market/stocks/' +
    day + '?adjusted=false&include_otc=false');
  assert.equal(hit.init.headers.Authorization, 'Bearer ' + env.MASSIVE_API_KEY);
  assert.equal(hit.init.headers['APCA-API-KEY-ID'], undefined);
  assert.equal(response.bars.length, 1);
  assert.equal(response.bars[0].date, day);
  assert.equal(response.bars[0].timestamp, '2026-12-25T01:00:00.000Z');
  assert.equal(response.bars[0].volume_scope, 'massive_23h');
  assert.equal(response.bars[0].volume, 25.25);
});

for (const [name, delta] of [
  ['invalid adjusted flag', { adjusted: true }], ['wrong results count', { resultsCount: 2 }],
  ['yesterday reference', { results: [{ ...grouped, t: grouped.t - 86_400_000 }] }],
  ['wrong status', { status: 'NOT_AUTHORIZED' }],
]) {
  test('Massive rejects ' + name, async () => {
    const { response } = await collectDay(env, 'massive', day, 'late', {
      clock: () => late, fetchImpl: async () =>
        Response.json({ adjusted: false, status: 'OK', results: [grouped], ...delta }),
    });
    assert.equal(response.reason, 'invalid_response');
  });
}

for (const [name, payload] of [
  ['bad low', { bars: { NVDA: [{ ...bar, l: 21 }] } }],
  ['bad time', { bars: { NVDA: [{ ...bar, t: day + 'T00:00:00' }] } }],
  ['zero volume', { bars: { NVDA: [{ ...bar, v: 0 }] } }],
  ['numeric string', { bars: { NVDA: [{ ...bar, c: '20' }] } }],
  ['wrong ticker', { bars: { ABCXYZ: [bar] } }],
  ['duplicate row', { bars: { NVDA: [bar, bar] } }],
  ['URL in response', { bars: {}, next_url: 'https://example.invalid' }],
  ['duplicate key', '{"bars":{},"b\\u0061rs":{}}'],
  ['invalid JSON', '{'],
]) {
  test('fail closed on ' + name, async () => {
    const { response } = await run(async () => typeof payload === 'string'
      ? new Response(payload) : Response.json(payload));
    assert.equal(response.reason, 'invalid_response');
    assert.deepEqual(response.bars, []);
    assert.equal(response.requests, 1);
  });
}

test('bounded pagination rejects a duplicate or cursor loop and drops partial data', async () => {
  for (const duplicate of [false, true]) {
    const { response } = await run(async () =>
      Response.json({ bars: duplicate ? { NVDA: [bar] } : {}, next_page_token: 'loop' }));
    assert.equal(response.requests, 2);
    assert.equal(response.reason, duplicate ? 'duplicate_bar' : 'invalid_pagination');
    assert.equal(response.bars.length, 0);
  }
});

test('HTTP error messages, redirects and timeouts are sanitized and bounded', async () => {
  for (const [code, reason] of [[301, 'http_error'], [401, 'access_denied'], [403, 'access_denied'],
    [429, 'rate_limited'], [503, 'transport_unavailable']]) {
    const { response } = await run(async () => new Response(env.APCA_API_SECRET_KEY, {
      status: code, headers: { Location: 'https://example.invalid' },
    }));
    assert.equal(response.reason, reason);
    assert.equal(response.requests, 1);
    assert.doesNotMatch(JSON.stringify(response), /unit-/);
  }
  const { response } = await run((_, { signal }) => new Promise((_, reject) =>
    signal.addEventListener('abort', () => reject(new Error(env.APCA_API_SECRET_KEY)))), { timeoutMs: 5 });
  assert.equal(response.reason, 'transport_unavailable');
  assert.doesNotMatch(JSON.stringify(response), /unit-/);
});

test('oversized response header stops parsing early', async () => {
  const { response } = await run(async () => Response.json({ bars: {} },
    { headers: { 'Content-Length': String(10 * 1024 * 1024) } }));
  assert.equal(response.reason, 'invalid_response');
});
