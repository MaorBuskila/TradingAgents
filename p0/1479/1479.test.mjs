// #1479 f6a154d467b7 concerns Python run_backtest. TS d25ed959 has append-only
// history, no Python rotation flag or equivalent resumable grid runner.
// From repository root, Node 24: node --test p0/1479/1479.test.mjs
// Optional: WORKER_REPO=/path/to/b57f53d9 for actual v23.20 summarize().
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { stripTypeScriptTypes } from 'node:module';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';

const source = part => readFile('upstream/src/' + part + '.ts', 'utf8');
const memory = await source('engine/memory');
// Extract the original fold and store. Stub localization and unused head-read defaults only.
const log = (await source('store/log'))
  .replace('import { message } from "../contracts/index.js";', 'const message = k => k;')
  .replace('import { SESSIONS } from "../contracts/limits.js";', 'const SESSIONS = {};');
const body = memory.match(/function fold\(entries: Entry\[\]\)[\s\S]*?return \{ decisions, outcomes, lessons \};\s*\}/);
assert.ok(body, 'review fold extraction on upstream changes');
const js = stripTypeScriptTypes(log + '\nexport ' + body[0], { mode: 'transform' });
const { LogWriter, readLog, fold } = await import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'));

const cells = ['2026-01-05','2026-01-12'];
const cap = 1;
async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'ta1479-'));
  t.after(() => rm(dir, {recursive:true, force:true}));
  const file = join(dir, 'decisions.jsonl');
  const writer = await LogWriter.open(file);
  try {
    for (const [i,id] of cells.entries()) {
      await writer.append({kind:'decision', id, instrument:'NVDA', rating:'Buy', effective:id});
      await writer.append({kind:'outcome', decision:id, state:'settled', netPct:[-4,2][i]});
    }
    await writer.sync();
  } finally { await writer.close(); }
  const { decisions, outcomes } = fold(await readLog(file));
  const scores = decisions.map(d => outcomes.get(d.id)).filter(o => o?.state === 'settled');
  // Simulate a capped live view and a resume selection. Neither is a TS grid API.
  return { scores, live: scores.slice(-cap) };
}

test('cap=1 display does not erase settled IDs needed after reopening the private log', async t => {
  const {scores,live} = await fixture(t);
  const pending = rows => cells.filter(id => !rows.some(o => o.decision === id));
  assert.deepEqual(pending(live), [cells[0]]);
  assert.deepEqual(pending(scores), []);
  assert.deepEqual(scores.map(o => o.netPct), [-4,2]);
});

test('Worker summary detects the bias if fed just the rotating view', {skip:!process.env.WORKER_REPO}, async t => {
  const {summarize} = await import(pathToFileURL(resolve(process.env.WORKER_REPO,'worker/v2312/lib/v20/metrics.mjs')));
  const {scores,live} = await fixture(t);
  const stats = rows => {
    const {count, winPct, meanPct} = summarize(rows.map(({netPct}) => ({status:'ok', netPct})));
    return [count, winPct, meanPct];
  };
  assert.deepEqual(stats(live), [1,100,2]);
  assert.deepEqual(stats(scores), [2,50,-1]);
});
