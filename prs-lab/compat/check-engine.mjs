// Run pinned ENGINE adapter tests against two supplied builds. No network or cloud credentials required.
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, symlinkSync, rmSync } from 'node:fs'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'

const [engineDir, baseline, overlay] = process.argv.slice(2)
if (!engineDir || !baseline || !overlay) throw Error('Usage: node check-engine.mjs <cloud243 directory> <baseline root> <overlay root>')
const pinned = {
  "test.mjs": "7ac7d5c0d9555237e4241430ab74e4e73478be21",
  "engine243.mjs": "298c63f663e2bd2e9e6f224cf66e0ceaaa71cc86",
  "data243.json": "9b18ef2f7732d8a22dfaf16219bfa698a469130e",
  "index.mjs": "91ac7cee3a29d040de7937fb0ee954ee14df9522"
}
const inputs = Object.entries(pinned).map(([path, sha]) => {
  const bytes = readFileSync(join(engineDir, path))
  const hash = createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex')
  assert.equal(hash, sha, 'ENGINE adapter changed, review before updating '+path)
  return [path, bytes]
})
const dir = mkdtempSync(join(dirname(fileURLToPath(import.meta.url)), '.compat-'))
try {
  for (const [label, root] of [['baseline', baseline], ['overlay', overlay]]) {
    const stage = join(dir, label), adapter = join(stage, 'cloud243')
    mkdirSync(adapter,{recursive:true})
    for (const [path, bytes] of inputs) writeFileSync(join(adapter,path),bytes)
    symlinkSync(resolve(root),join(stage,'upstream'),'dir')
    console.log('Checking '+label)
    execFileSync(process.execPath,['--test','cloud243/test.mjs'],{
      cwd:stage, stdio:'inherit', env:{TZ:'UTC'}, timeout:30000
    })
  }
} finally { rmSync(dir,{recursive:true,force:true}) }
