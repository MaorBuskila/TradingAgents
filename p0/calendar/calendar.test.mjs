// Run from repo root with Node 24: node --test p0/calendar/calendar.test.mjs
// #1504 concerns the legacy Python Yahoo adapter. Exercise the pinned TS path
// after BARS validation, using valid fixture objects. No live data or Zod required.
import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {stripTypeScriptTypes} from 'node:module';

const read = name => readFileSync(join('upstream/src',name+'.ts'),'utf8');
const original = read('tools/indicators');

function applyOverlay() {
  const dir = mkdtempSync(join(tmpdir(),'calendar-'));
  try {
    const file = 'src/tools/indicators.ts';
    mkdirSync(join(dir,'src/tools'),{recursive:true});
    writeFileSync(join(dir,file),original);
    const git = (...args) => execFileSync('git',args,{cwd:dir,encoding:'utf8'});
    assert.equal(git('hash-object',file).trim(),'cf6ec63a5121efcc6b21ad68a449ced09656b862');
    git('apply',join(import.meta.dirname,'calendar.patch'));
    return readFileSync(join(dir,file),'utf8');
  } finally {
    rmSync(dir,{recursive:true,force:true});
  }
}

async function compile(source) {
  const series = read('tools/series');
  const helpers = series.slice(series.indexOf('export function fromBars'),series.indexOf('/**\n * Holdings in one currency'));
  const body = source.slice(source.indexOf('      const bars = parsed.data;'),source.indexOf('\n    },\n    render('));
  const num = source.match(/^const num = .*$/m)[0];
  const code = [read('compute/indicators'),read('data/instrument-key'),helpers,num,
    'class ToolRefusalError extends Error {}',
    'export async function run(data,from){const parsed={data};const indicators=[{name:"sma",periods:[2]}];',
    body,'}'].join('\n');
  const js = stripTypeScriptTypes(code,{mode:'transform'});
  return (await import('data:text/javascript,'+encodeURIComponent(js))).run;
}

const before = await compile(original);
const after = await compile(applyOverlay());
function fixture(closes) {
  const dates = closes.map((_,i) => '2026-05-0'+(5+i));
  return {symbol:'AAPL',instrument:'AAPL',interval:'daily',quoted_as:'price',
    currency:'USD',price_basis:null,complete:null,notes:[],from:dates[0],through:dates.at(-1),
    dates,closes,opens:closes,highs:closes,lows:closes,volumes:closes.map(()=>100),states:closes.map(()=>null)};
}
const incomplete = fixture([100,102,104,null]);
test('latest missing weekday is omitted with a note, without changing SMA or provenance',async()=>{
  const prior = await before(incomplete);
  const result = await after(incomplete);
  assert.deepEqual(prior.payload.notes,[]);
  assert.match(result.payload.notes.join(' '),/omitted for missing close: 1.*2026-05-08/);
  assert.doesNotMatch(result.payload.notes.join(' '),/holiday|not a trading day/i);
  assert.equal(result.provenance.as_of,'2026-05-07');
  assert.deepEqual(result.payload.dates,['2026-05-05','2026-05-06','2026-05-07']);
  assert.deepEqual(result.payload.columns,prior.payload.columns);
  assert.equal(Object.values(result.payload.columns)[0].at(-1),103);
});
test('range refusal describes available data only',async()=>{
  await assert.rejects(before(incomplete,'2026-05-08'),/last session/);
  await assert.rejects(after(incomplete,'2026-05-08'),/last usable close, 2026-05-07/);
});
test('interior missing row preserves date alignment',async()=>{
  const {payload} = await after(fixture([100,null,104,106]));
  assert.deepEqual(payload.closes,[100,104,106]);
  assert.deepEqual(payload.dates,['2026-05-05','2026-05-07','2026-05-08']);
  assert.match(payload.notes[0],/2026-05-06/);
});
test('complete bars unchanged and no synthetic dates across gaps',async()=>{
  const data=fixture([100,102,104]);
  data.dates[0]='2026-05-04';
  data.from=data.dates[0];
  assert.deepEqual(await after(data),await before(data));
  assert.deepEqual((await after(data)).payload.dates,data.dates);
});
test('all missing closes remain a refusal',async()=>{
  await assert.rejects(after(fixture([null,null])),/no closes/);
});
