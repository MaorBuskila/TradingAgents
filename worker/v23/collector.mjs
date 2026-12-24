// Server-side only. A collector has no account, trade or arbitrary URL capability.
// https://docs.alpaca.markets/us/reference/stockbars
// https://massive.com/docs/rest/stocks/aggregates/daily-market-summary
import { DAYS, SYMBOLS, windowFor } from './store.mjs';

const REQUIRED = {
  alpaca: ['APCA_API_KEY_ID', 'APCA_API_SECRET_KEY'],
  massive: ['MASSIVE_API_KEY'],
};
const MAX_PAGE = 6 * 1024 * 1024;
const MAX_PAGES = 10;
const TIMEOUT_MS = 12_000;
const WANTED = new Set(SYMBOLS);

export function credentialStatus(env) {
  const enabled = env.V23_PILOT_ENABLED === '1';
  const providers = {};
  for (const [source, keys] of Object.entries(REQUIRED)) {
    const missing = keys.filter(key =>
      typeof env[key] !== 'string' || !/^[!-~]{1,512}$/.test(env[key]));
    const authorized = env['V23_' + source.toUpperCase() + '_AUTHORIZED'] === '1';
    providers[source] = { missing, authorized, ready: enabled && authorized && !missing.length };
  }
  return { enabled, ...providers };
}

function endpoint(env, source, day) {
  if (source === 'massive') {
    const url = new URL('https://api.massive.com/v2/aggs/grouped/locale/us/market/stocks/' + day);
    url.search = 'adjusted=false&include_otc=false';
    return { url, headers: { Authorization: 'Bearer ' + env.MASSIVE_API_KEY } };
  }
  const url = new URL('https://data.alpaca.markets/v2/stocks/bars');
  // Frozen winter calendar only. The early window opens 30 minutes after the close.
  const close = windowFor(day, 'early').start - 30 * 60_000;
  url.search = new URLSearchParams({
    symbols: SYMBOLS.join(','), timeframe: '1Day', feed: 'sip', adjustment: 'raw',
    asof: '-', start: day + 'T00:00:00-05:00', end: new Date(close).toISOString(),
    limit: '10000', sort: 'asc',
  }).toString();
  return { url, headers: {
    'APCA-API-KEY-ID': env.APCA_API_KEY_ID,
    'APCA-API-SECRET-KEY': env.APCA_API_SECRET_KEY,
  } };
}

function requireValid(condition) {
  if (!condition) throw new TypeError('invalid_response');
}

// JSON.parse alone silently selects the last occurrence of a duplicate key.
// Scan tokens only after the built-in parser has validated the JSON grammar.
function uniqueJson(text) {
  const parsed = JSON.parse(text);
  const keys = [];
  const tokens = /[{}]|"(?:[^"\\]|\\.)*"\s*:?/g;
  for (const [token] of text.matchAll(tokens)) {
    if (token === '{') keys.push(new Set());
    else if (token === '}') keys.pop();
    else if (token.endsWith(':')) {
      const key = JSON.parse(token.slice(0, -1));
      const group = keys[keys.length - 1];
      requireValid(!group.has(key));
      group.add(key);
    }
  }
  return parsed;
}

async function limitedJson(response) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let text = '', bytes = 0;
  try {
    requireValid(Number(response.headers.get('Content-Length')) <= MAX_PAGE);
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      requireValid(bytes <= MAX_PAGE);
      text += decoder.decode(value, { stream: true });
    }
    return uniqueJson(text + decoder.decode());
  } finally {
    await reader.cancel().catch(() => {});
  }
}

function retryDelay(header, now) {
  if (!header) return 0;
  const delay = /^\d+$/.test(header) ? Number(header) * 1000 : Date.parse(header) - now;
  // A retry beyond any sampling window may not roll into a later phase.
  return Number.isNaN(delay) ? 0 : Math.min(86_400_000, Math.max(0, delay));
}

async function page(fetchImpl, url, headers, timeout, clock) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const res = await fetchImpl(url.href, {
      method: 'GET', redirect: 'manual', cache: 'no-store',
      headers, signal: controller.signal,
    });
    if (res.status !== 200 || res.redirected) {
      await res.body?.cancel().catch(() => {});
      if (res.status === 401 || res.status === 403) return { failure: 'access_denied' };
      if ([408, 429, 500, 502, 503, 504].includes(res.status)) {
        return {
          failure: res.status === 429 ? 'rate_limited' : 'transport_unavailable',
          retryAfterMs: retryDelay(res.headers.get('Retry-After'), clock()),
        };
      }
      return { failure: 'http_error' };
    }
    try {
      return { data: await limitedJson(res) };
    } catch {
      return { failure: controller.signal.aborted ? 'transport_unavailable' : 'invalid_response' };
    }
  } catch {
    return { failure: 'transport_unavailable' };
  } finally {
    clearTimeout(timer);
  }
}

function normalize(raw, symbol, provider, day, when) {
  const { o: open, h: high, l: low, c: close, v: volume, t } = raw;
  requireValid([open, high, low, close, volume].every(v => Number.isFinite(v) && v > 0));
  requireValid(low <= Math.min(open, close) && Math.max(open, close) <= high);
  const midnight = Date.parse(day + 'T00:00:00-05:00');
  const sip = provider === 'alpaca';
  const stamp = sip ? Date.parse(t) : t;
  if (sip) {
    requireValid(typeof t === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(t));
    requireValid(stamp === midnight);
  } else {
    // Massive timestamps belong to the NY trading date, often the next UTC date.
    requireValid(Number.isSafeInteger(t) && t >= midnight && t < midnight + 86_400_000);
  }
  requireValid(stamp <= when);
  return {
    symbol, date: day, source: provider, open, high, low, close, volume,
    currency: 'USD', basis: 'raw', session: 'regular',
    timestamp: new Date(stamp).toISOString(), fetched_at: new Date(when).toISOString(),
    volume_scope: sip ? 'sip_daily' : 'massive_23h',
  };
}

function unpack(data, provider) {
  requireValid(data && !data.error && !data.next_url);
  if (provider === 'massive') {
    requireValid(data.adjusted === false && ['OK', 'DELAYED'].includes(data.status));
    requireValid(Array.isArray(data.results) && !data.next_page_token &&
      (data.resultsCount === undefined || data.resultsCount === data.results.length));
    const rows = [];
    for (const row of data.results) {
      requireValid(typeof row.T === 'string');
      if (WANTED.has(row.T)) rows.push([row.T, row]);
    }
    return { rows };
  }
  requireValid(data.bars && typeof data.bars === 'object' && !Array.isArray(data.bars));
  const rows = [];
  for (const [symbol, group] of Object.entries(data.bars)) {
    requireValid(WANTED.has(symbol) && Array.isArray(group) && group.length <= 1);
    if (group.length) rows.push([symbol, group[0]]);
  }
  return { rows, token: data.next_page_token };
}

// Retry timing belongs to the D1 job, never a Worker sleep or a hidden retry loop.
export async function collectDay(env, provider, day, phase, {
  clock = Date.now, fetchImpl = fetch, timeoutMs = TIMEOUT_MS,
} = {}) {
  let requests = 0;
  function result(status, reason, bars = [], retryAfterMs = 0) {
    return { response: { provider, day, status, reason, requests, bars }, retryAfterMs };
  }
  if (!Object.hasOwn(REQUIRED, provider) || !DAYS.includes(day) ||
      !['early', 'late', 'next'].includes(phase) || (provider === 'massive' && phase === 'early')) {
    return result('blocked', 'too_early');
  }
  const gates = credentialStatus(env);
  const auth = gates[provider];
  if (auth.missing.length) return result('blocked', 'missing_credentials');
  if (!auth.ready) return result('blocked', 'authorization_required');
  const { start, end } = windowFor(day, phase);
  const { url, headers } = endpoint(env, provider, day);
  const bars = new Map(), cursors = new Set();
  const first = Number(clock());
  const deadline = Math.min(first + 40_000, end);
  while (true) {
    const when = Number(clock());
    if (!(when >= start && when >= first && when < end)) return result('blocked', 'too_early');
    if (when >= deadline) return result('error', 'transport_unavailable');
    requests++;
    const reply = await page(fetchImpl, url, headers,
      Math.min(timeoutMs, TIMEOUT_MS, deadline - when), clock);
    if (reply.failure) {
      const blocked = ['access_denied', 'rate_limited'].includes(reply.failure);
      return result(blocked ? 'blocked' : 'error', reply.failure, [], reply.retryAfterMs);
    }
    try {
      const { rows, token } = unpack(reply.data, provider);
      for (const [symbol, raw] of rows) {
        if (bars.has(symbol)) return result('error', 'duplicate_bar');
        bars.set(symbol, normalize(raw, symbol, provider, day, when));
      }
      if (token == null) break;
      if (requests >= MAX_PAGES || typeof token !== 'string' || !token || token.length > 4096 ||
          cursors.has(token) || Object.values(headers).some(value => token.includes(value))) {
        return result('error', 'invalid_pagination');
      }
      cursors.add(token);
      url.searchParams.set('page_token', token);
    } catch {
      return result('error', 'invalid_response');
    }
  }
  const selected = SYMBOLS.filter(s => bars.has(s)).map(s => bars.get(s));
  return selected.length === SYMBOLS.length ? result('ok', '', selected)
    : result('partial', 'missing_symbols', selected);
}
