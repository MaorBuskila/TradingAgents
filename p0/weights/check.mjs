// Node 24, from repo root: node p0/weights/check.mjs
// Upstream d25ed9596a620534371509bad36966af32d732e0 already corrects drift.
// Apply only the last projection from TauricResearch/TradingAgents#1768 in a disposable tree.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
const src = p => readFileSync('upstream/src/'+p+'.ts','utf8');
const original = src('compute/optimize');
const build = async code => {
  const parts = [src('contracts/limits').match(/export const OPTIMIZER[^]*?\n}/)[0],src('compute/portfolio').match(/export function times[^]*?\n}/)[0],code.slice(code.indexOf('export function projectCapped'),code.indexOf('function sameHolding'))];
  return (await import('data:text/javascript,'+encodeURIComponent(stripTypeScriptTypes(parts.join('\n'))))).meanVariance;
};
const tmp = mkdtempSync(join(tmpdir(), "weights-"));
const path = "src/compute/optimize.ts";
let patched;
try {
  mkdirSync(join(tmp, "src/compute"), { recursive: true });
  writeFileSync(join(tmp, path), original);
  const git = (...args) => execFileSync("git", args, {cwd:tmp, encoding:"utf8"});
  assert.equal(git("hash-object", path).trim(), "8ef40e285c68cd895e8a4df47a98d2d0c7fdc3e1");
  git("apply", join(import.meta.dirname, "weights.patch"));
  patched = readFileSync(join(tmp, path), "utf8");
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
const before = await build(original);
const after = await build(patched);
const sum = w => w.reduce((a,b) => a+b, 0);
const feasible = (w,cap) => w.every(x => x >= 0 && x <= cap) && Math.abs(sum(w)-1) <= 1e-12;
const identity = [[1,0,0],[0,1,0],[0,0,1]];
const example = [identity,[0,0,0],0,1/3];
console.log({before:before(...example), after:after(...example)});
assert.ok(!feasible(before(...example),1/3));
assert.ok(feasible(after(...example),1/3));
for (const [lambda, cap, answer] of [[0,1,[0.5,0.5]], [1,0.999,[0.999,0.001]]]) {
  const w = after([[1,0],[0,1]],[1,0],lambda,cap);
  assert.ok(w.every((x,i) => Math.abs(x-answer[i]) < 1e-12));
}
let seed = 1768;
const rnd = () => (seed = (Math.imul(1664525,seed)+1013904223)>>>0)/2**32;
let failures = 0;
for (let i=0; i<2000; i++) {
  const n = 2 + i%5;
  const a = Array.from({length:n}, () => rnd()*2-1);
  const sigma = a.map((x,j) => a.map((y,k) => x*y+(j===k?1e-14:0)));
  const mu = a.map(() => rnd());
  const cap = [1/n,1/(n-1),1/n+(1-1/n)*rnd()][i%3];
  const args = [sigma,mu,10**(i%20),cap];
  const old = before(...args);
  const w = after(...args);
  if (!feasible(old,cap)) failures++;
  assert.equal(w.length,n);
  assert.ok(feasible(w,cap), "case "+i);
  assert.ok(w.every((x,j) => Math.abs(x-old[j]) < 1e-10), "unexpected shift "+i);
}
console.log("2000 synthetic cases, strict feasibility failures", {before:failures, after:0});
