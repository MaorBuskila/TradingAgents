// Trusted timer entry point only. Never mount this as a public HTTP handler.
// The host invokes runTick(env) periodically. Repeated or overlapping ticks
// contend for the same fenced job. No timers or jobs start at module import.
import { DAYS, PHASES, claim, failLease, saveSnapshot, windowFor } from './store.mjs';
import { collectDay, credentialStatus } from './collector.mjs';
export { credentialStatus };

export function activeWindows(nowMs) {
  const now = Number(nowMs);
  if (!Number.isSafeInteger(now)) throw new TypeError('Invalid scheduler clock');
  const windows = [];
  for (const phase of PHASES) {
    for (const day of DAYS) {
      const { start, end } = windowFor(day, phase);
      if (start <= now && now < end) windows.push({ day, phase, start, end });
    }
  }
  return windows;
}

function retryPolicy(replies) {
  const failures = replies.map(x => x.response.reason);
  // Access or data integrity failures require inspection. Never repeatedly
  // present a denied key to get past a second source's transient failure.
  const stop = ['access_denied', 'invalid_response', 'invalid_pagination',
    'duplicate_bar', 'http_error'];
  const transient = ['transport_unavailable', 'rate_limited', 'missing_symbols'];
  return {
    retry: !failures.some(x => stop.includes(x)) && failures.some(x => transient.includes(x)),
    retryAfterMs: Math.max(...replies.map(x => x.retryAfterMs)),
  };
}

async function runWindow(env, window, options, readiness) {
  const { day, phase, end } = window;
  const db = env.V23_DB;
  const providers = phase === 'early' ? ['alpaca'] : ['alpaca', 'massive'];
  const job = { day, phase };
  if (!providers.some(key => readiness[key].ready)) {
    return { ...job, status: 'no_enabled_providers' };
  }
  const now = () => Number(options.clock());
  const started = now();
  if (!(started >= window.start && started < end)) return { ...job, status: 'outside_window' };
  const lease = await claim(db, day, phase, started);
  if (!lease) return { ...job, status: 'not_due' };
  job.attempt = lease.attempt;
  try {
    const replies = await Promise.all(providers.map(provider =>
      collectDay(env, provider, day, phase, options)));
    const cutoff = now();
    if (!(started <= cutoff && cutoff < Math.min(end, lease.expires))) {
      return { ...job, status: 'window_or_lease_expired' };
    }
    const responses = Object.fromEntries(replies.map(x => [x.response.provider, x.response]));
    const receipt = await saveSnapshot(db, lease, cutoff, responses, retryPolicy(replies));
    const attempts = Object.fromEntries(Object.entries(responses).map(([name, response]) => [
      name, { status: response.status, reason: response.reason,
        requests: response.requests, received: response.bars.length },
    ]));
    const complete = replies.every(x => x.response.status === 'ok');
    return {
      ...job, status: receipt.retry_at != null ? 'retry' : complete ? 'complete' : 'incomplete',
      retry_at: receipt.retry_at ?? null, snapshot_id: receipt.snapshot_id,
      counts: receipt.counts, attempts,
    };
  } catch {
    // A committed save followed by a lost response cannot be undone by a
    // stale lease. A failed D1 write leaves a retry or an expiring lease.
    const result = await failLease(db, lease, now(), { retry: true });
    return { ...job, status: 'storage_error', retry_at: result.retry_at ?? null };
  }
}

export async function runTick(env, { clock = Date.now, fetchImpl = fetch, timeoutMs } = {}) {
  const readiness = credentialStatus(env);
  const report = { readiness, trading_approved: false, jobs: [] };
  if (!readiness.enabled) return { ...report, status: 'disabled' };
  if (!readiness.alpaca.ready && !readiness.massive.ready) {
    return { ...report, status: 'no_enabled_providers' };
  }
  if (!env.V23_DB) return { ...report, status: 'missing_private_database' };
  const windows = activeWindows(clock());
  if (!windows.length) return { ...report, status: 'outside_window' };
  for (const window of windows) {
    try {
      report.jobs.push(await runWindow(env, window, { clock, fetchImpl, timeoutMs }, readiness));
    } catch {
      // Database and transport error strings are never exposed to the caller.
      report.jobs.push({ day: window.day, phase: window.phase, status: 'storage_error' });
    }
  }
  return { ...report, status: 'checked' };
}
