// Apply after P026 returns and P027 risk in a disposable copy only.
import {readFileSync, writeFileSync} from 'node:fs'
import {isAbsolute, join} from 'node:path'
import assert from 'node:assert/strict'

const root=process.argv[2]
assert.ok(root && isAbsolute(root),'supply absolute path to staged upstream')
const read=path=>readFileSync(join(root,path),'utf8')
const pending=new Map()
function stage(path,changes) {
  let source=read(path)
  for (const [before,after] of changes) {
    assert.equal(source.split(before).length,2,'Unexpected source in '+path+' at '+before)
    source=source.replace(before,()=>after)
  }
  pending.set(path,source)
}
assert.match(read('src/compute/correlation.ts'),/hi - lo <= noise/,'P026 returns required')
assert.match(read('src/compute/risk.ts'),/centeredReturns\(ra, ma\)/,'P027 risk required')
stage('src/compute/risk.ts',[
  ['correlation: number;', 'correlation: number | null;'],
  ['r_squared: number;', 'r_squared: number | null;'],
  ['const correlation = va === 0 ? 0 : cov / Math.sqrt(va * vb);',
   'const correlation = va === 0 ? null : Math.max(-1, Math.min(1, cov / Math.sqrt(va * vb)));'],
  ['correlation: round(correlation, 4),','correlation: correlation === null ? null : round(correlation, 4),'],
  ['r_squared: round(correlation ** 2, 4),','r_squared: correlation === null ? null : round(correlation ** 2, 4),']
])
stage('src/tools/risk.ts',[
  ['z.custom<Relative>((v) => !!v && typeof v === "object" && "beta" in v)',
   `z.custom<Relative>((v) => {
    if (!v || typeof v !== "object" || !("beta" in v) || !Number.isFinite(v.beta)
      || !("correlation" in v) || !("r_squared" in v)) return false;
    const { correlation, r_squared } = v;
    if (correlation === null) return r_squared === null;
    return typeof correlation === "number" && Math.abs(correlation) <= 1 &&
      typeof r_squared === "number" && r_squared >= 0 && r_squared <= 1;
  })`],
  ['correlation ${relative.correlation}, R squared ${relative.r_squared}',
   'correlation ${relative.correlation ?? "undefined (constant returns)"}, R squared ${relative.r_squared ?? "undefined (constant returns)"}']
])
// Keep the earlier regression but update the single superseded expectation in the copy.
stage('tests/risk.test.mjs',[
  ['assert.equal(asset.correlation, 0);','assert.equal(asset.correlation, null);\n    assert.equal(asset.r_squared, null);']
])
for (const [path,source] of pending) writeFileSync(join(root,path),source)
