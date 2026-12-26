// Diagnostic only. Keep the official lockfile, optional packages and npm ci intact.
import {createHash} from 'node:crypto'
import {readFileSync,existsSync} from 'node:fs'
import {homedir} from 'node:os'
import {join} from 'node:path'
import assert from 'node:assert/strict'
const root=process.env.npm_config_cache||join(homedir(),'.npm')
const lock=readFileSync('upstream/package-lock.json')
const id=createHash('sha1').update('blob '+lock.length+'\0').update(lock).digest('hex')
assert.equal(id,'5141bffdec9411ef07d3b031669631fd844aaf4e','unexpected lockfile')
const {packages}=JSON.parse(lock)
const missing=[]
let verified=0
for(const [key,entry] of Object.entries(packages)){
  if(!key)continue
  const [algorithm,b64]=entry.integrity.split('-')
  assert.equal(algorithm,'sha512')
  const hex=Buffer.from(b64,'base64').toString('hex')
  const path=join(root,'_cacache','content-v2',algorithm,hex.slice(0,2),hex.slice(2,4),hex.slice(4))
  if(existsSync(path)){
    assert.equal(createHash(algorithm).update(readFileSync(path)).digest('hex'),hex,key+' cache mismatch')
    verified++
  }else missing.push({key,version:entry.version,optional:!!entry.optional})
}
console.log({verified,missing:missing.length,nonOptionalMissing:missing.filter(x=>!x.optional).length})
if(process.argv.includes('--list'))console.log(JSON.stringify(missing,null,2))
if(missing.some(x=>!x.optional))process.exitCode=1
