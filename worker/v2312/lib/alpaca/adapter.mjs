// Server-only historical check, adapted from the fixed v23.11 Alpaca reader.
// Its single completed NY session falls outside the forward pilot ledger.
// No trading API, portfolio data, alternate feed or client-selectable URL.
export const SYMBOLS = Object.freeze([
  'NVDA','AAPL','MSFT','AMZN','GOOGL','META','TSLA','AVGO','AMD','INTC',
  'QCOM','MU','AMAT','LRCX','ADI','TXN','CSCO','ORCL','CRM','IBM',
  'ADBE','NFLX','COST','WMT','HD','NKE','MCD','SBUX','KO','PEP',
  'PG','JNJ','PFE','MRK','ABBV','LLY','UNH','JPM','BAC','GS',
  'V','MA','XOM','CVX','CAT','GE','BA','DIS','CRH','CTSH',
])

const DAY = '2026-12-23'
const START = DAY + 'T00:00:00-05:00'
const END = DAY + 'T16:00:00-05:00'
const CLOSE = Date.parse(END)
const MAX_PAGE = 256 * 1024
const MAX_PAGES = 3
const WANTED = new Set(SYMBOLS)
const validKey = value => typeof value === 'string' && /^[!-~]{1,512}$/.test(value)
const record = value => value && typeof value === 'object' && !Array.isArray(value)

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


async function page(fetchImpl, url, headers) {
  const controller = new AbortController()
  const offline = { failure: 'transport_unavailable' }
  let timer
  const timeout = new Promise(resolve => {
    timer = setTimeout(() => {
      controller.abort()
      resolve(offline)
    }, 9000)
  })
  const work = async () => {
    const res = await fetchImpl(url.href, {
      method: 'GET', redirect: 'manual', cache: 'no-store', headers, signal: controller.signal,
    })
    if (res.status !== 200 || res.redirected) {
      // Neither error bodies nor locations may be logged or returned.
      res.body?.cancel().catch(() => {})
      if (res.status === 401 || res.status === 403) return { failure: 'access_denied' }
      if (res.status === 429) return { failure: 'rate_limited' }
      if (res.status === 408 || res.status >= 500) return offline
      return { failure: 'http_error' }
    }
    try {
      return { data: await limitedJson(res) }
    } catch {
      return controller.signal.aborted ? offline : { failure: 'invalid_response' }
    }
  }
  try {
    return await Promise.race([work(), timeout])
  } catch {
    return offline
  } finally {
    clearTimeout(timer)
  }
}

function normalize(symbol, bar) {
  requireValid(record(bar))
  const { o: open, h: high, l: low, c: close, v: volume, t } = bar
  requireValid([open, high, low, close, volume].every(v => Number.isFinite(v) && v > 0))
  requireValid(low <= Math.min(open, close) && Math.max(open, close) <= high)
  // Midnight in New York on this fixed December session is 05:00 UTC.
  requireValid(typeof t === 'string' &&
    /^2026-12-23T(?:05:00:00(?:[.]0+)?(?:Z|[+]00:00)|00:00:00(?:[.]0+)?-05:00)$/.test(t))
  return { symbol, open, high, low, close, volume }
}

export async function probe(env, { fetchImpl = fetch, nowMs = Date.now() } = {}) {
  const clockOk = Number.isSafeInteger(nowMs) && Number.isFinite(new Date(nowMs).getTime())
  const asOf = new Date(clockOk ? nowMs : Date.now()).toISOString()
  let requests = 0
  const result = (status, reason, rows = []) => ({ status, reason, day: DAY, asOf, requests, rows })
  const id = env?.APCA_API_KEY_ID
  const secret = env?.APCA_API_SECRET_KEY
  if (!validKey(id) || !validKey(secret)) return result('blocked', 'missing_credentials')
  if (!clockOk || nowMs < CLOSE + 30 * 60_000) return result('blocked', 'too_early')

  const url = new URL('https://data.alpaca.markets/v2/stocks/bars')
  url.search = new URLSearchParams({
    symbols: SYMBOLS.join(','), timeframe: '1Day', feed: 'sip', adjustment: 'raw',
    asof: '-', start: START, end: new Date(CLOSE).toISOString(), limit: '10000', sort: 'asc',
  }).toString()
  const headers = { 'APCA-API-KEY-ID': id, 'APCA-API-SECRET-KEY': secret }
  const bars = new Map(), tokens = new Set()
  while (true) {
    requests++
    const { data, failure } = await page(fetchImpl, url, headers)
    if (failure) {
      const blocked = failure === 'access_denied' || failure === 'rate_limited'
      return result(blocked ? 'blocked' : 'error', failure)
    }
    try {
      requireValid(record(data) && !data.error && !data.next_url && record(data.bars))
      for (const [symbol, group] of Object.entries(data.bars)) {
        requireValid(WANTED.has(symbol) && Array.isArray(group))
        if (group.length === 0) continue
        if (group.length > 1 || bars.has(symbol)) return result('error', 'duplicate_bar')
        bars.set(symbol, normalize(symbol, group[0]))
      }
      const token = data.next_page_token
      if (token == null) break
      if (requests >= MAX_PAGES || typeof token !== 'string' || !/^[!-~]{1,4096}$/.test(token) ||
          tokens.has(token) || token.includes(id) || token.includes(secret)) {
        return result('error', 'invalid_pagination')
      }
      tokens.add(token)
      url.searchParams.set('page_token', token)
    } catch {
      return result('error', 'invalid_response')
    }
  }
  const rows = SYMBOLS.filter(symbol => bars.has(symbol)).map(symbol => bars.get(symbol))
  return rows.length === SYMBOLS.length ? result('ok', null, rows) : result('partial', 'missing_symbols', rows)
}
