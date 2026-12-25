// Node 24 from repo root, with upstream/dist built: node --test p0/1635/1635.test.mjs
// #1635 rejects infinite prices. TS keeps the benchmark calendar, so a bad
// close must yield a gap rather than moving the observation to a later day.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { pathToFileURL } from 'node:url';

const file = readFileSync('upstream/src/engine/settlement.ts','utf8');
const patch = readFileSync(new URL('./1635.patch', import.meta.url),'utf8');
const [oldLine, newLine] = patch.split('\n').filter(l => /^[-+] /.test(l)).map(l => l.slice(1));
assert.ok(oldLine && newLine && file.includes(oldLine) !== file.includes(newLine));
const before = file.replace(newLine,oldLine);
const after = file.replace(oldLine,newLine);

// Use both complete versions of the real TS module without modifying the checkout.
async function load(source) {
  const js = stripTypeScriptTypes(source, {mode:'transform'})
    .replaceAll('../contracts/', pathToFileURL('upstream/dist/contracts/').href);
  return (await import('data:text/javascript,'+encodeURIComponent(js))).settle;
}
const baseline = await load(before);
const fixed = await load(after);
const dates = [5,6,7,8,9,12,13,14].map(d => '2026-01-'+String(d).padStart(2,'0'));
const bars = base => dates.map((date,i) => ({date,close:base+i,final:true}));
function run(fn, side=0, i=1, close=101, today=dates.at(-1), final=true) {
  const series = [bars(100),bars(400)];
  series[side][i]={date:dates[i],close,final};
  return fn(dates[0],...series,today,{sessions:5,decidedAt:dates[0]+'T22:00:00Z'});
}
test('baseline scores infinity as a total loss at entry and as infinite profit at exit',()=>{
  assert.equal(run(baseline,0,1,Infinity).raw,-1);
  assert.equal(run(baseline,0,6,Infinity).raw,Infinity);
});
test('invalid closes keep fixed session dates on either side of the comparison',()=>{
  for(const side of [0,1]) for(const i of [1,3,6]) for(const bad of [Infinity,-Infinity,NaN,0,-1,null]) {
    const result=run(fixed,side,i,bad);
    assert.deepEqual(result,{state:'gap',reason:'no close for '+dates[i]});
  }
});
test('expiry uses the original exit date and never scores the gap',()=>{
  assert.equal(run(fixed,1,6,Infinity,'2026-02-12').state,'gap');
  assert.deepEqual(run(fixed,1,6,Infinity,'2026-02-13'),
    {state:'unsettleable',reason:'no close for 2026-01-13',resolved:'2026-02-13'});
});
test('ordinary returns, finality and observations outside the window stay intact',()=>{
  const settled=run(fixed);
  assert.deepEqual(settled,run(baseline));
  assert.equal(settled.entry.date,dates[1]);
  assert.equal(settled.resolved,dates[6]);
  assert.equal(settled.alpha,(106/101-1)-(406/401-1));
  assert.equal(run(fixed,0,3,103,dates[7],false).state,'immature');
  for(const i of [0,7]) assert.deepEqual(run(fixed,0,i,Infinity),settled);
});
