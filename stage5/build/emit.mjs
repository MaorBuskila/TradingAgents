// Runtime-only TS transformation for the offline regression graph.
// Do not use these outputs for a site, live calls or type-check certification.
import {stripTypeScriptTypes} from 'node:module'
import fs from 'node:fs'
import {dirname} from 'node:path'
import assert from 'node:assert/strict'
for (const p of fs.readdirSync('upstream/src',{recursive:true})) {
  if (!p.endsWith('.ts') && !p.endsWith('.json')) continue
  const dest='upstream/dist/'+p.replace(/\.ts$/,'.js')
  fs.mkdirSync(dirname(dest),{recursive:true})
  let src=fs.readFileSync('upstream/src/'+p,'utf8')
  if (p.endsWith('.ts')) {
    // Only data mapping is exercised with local fixtures. No HTTP implementation.
    if (p==='data/tauric/transport.ts') {
      const section=(a,b)=>{
        const start=src.indexOf(a), end=src.indexOf(b)
        assert(start>=0 && end>start)
        return src.slice(start,end)
      }
      src=src.match(/^import (?:applicationsPinned|pinned) .*$/gm).join('\n')+'\n'+
        section('const KNOWN_CODES =','// Answers are checked')+
        section('const PAGE_MAX =','function pointer(')
    }
    src=stripTypeScriptTypes(src,{mode:'transform'}).replaceAll('from "zod"', 'from "zod/v4"')
  }
  fs.writeFileSync(dest,src)
}
