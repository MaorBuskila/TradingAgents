import {readFileSync, writeFileSync, mkdirSync} from 'node:fs'
import {resolve} from 'node:path'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
import {bind} from '../stage4c/bind.mjs'

// Only a disposable, unlinked git archive. No deployment or database access.
const root=resolve(process.argv[2])
const file=p=>resolve(root,p)
const input=p=>readFileSync(new URL(p,import.meta.url),'utf8')
const pinned=(p,hash)=>{
 const src=readFileSync(file(p),'utf8')
 assert.equal(createHash('sha256').update(src).digest('hex'),hash,p)
 return src
}
import {existsSync} from 'node:fs'
for(const p of ['.git','app/Preview.tsx','app/DailyReview.tsx','lib/release'])assert(!existsSync(file(p)),p)
const shell=bind(readFileSync(file('app/WatchCenter.tsx'),'utf8'))
assert(shell.includes('open={research}'))
const page=pinned('app/page.tsx','7132f58688f4373ca0fa8a87dcb8ae07b676b9f184def4406360659dd4a7f15f')
 .replace('  return <WatchCenter ',`  const snapshot=day||!watch?null:await loadDaily(env,getChatGPTUser,watch.expected)
  return <WatchCenter snapshot={snapshot} `)
const worker=pinned('worker/index.ts','a0a10229cdda6f5fdb32234e3539007412233bb4938a671866c9295a44a3bdb6')
 .replace('  fetch(request:', '  async fetch(request:')
 .replace('    return runWithConnectorBinding','    const response = await runWithConnectorBinding')
 .replace('\n  },',`
    const mode=(env as {S5_MODE?:string}).S5_MODE
    if(!mode || !['five','portfolio'].includes(mode) || response.status===101) return response
    const privateResponse=new Response(response.body,response)
    privateResponse.headers.set('Cache-Control','private, no-store')
    return privateResponse
  },`)
assert(page.includes('snapshot={snapshot}') && worker.includes('private, no-store'))
mkdirSync(file('lib/release'))
const files={
 'app/page.tsx':"import {getChatGPTUser} from './chatgpt-auth'\nimport {loadDaily} from '../lib/release/read.mjs'\n"+page,
 'worker/index.ts':worker,'app/WatchCenter.tsx':shell,
 'app/Preview.tsx':input('../stage4c/Preview.tsx').replace(' · Dev · ',' · v24 · ').replace('data-dev-review','data-daily-review'),
 'app/DailyReview.tsx':input('../stage4a/DailyReview.tsx'),
 'lib/release/read.mjs':input('./read.mjs'),
 'lib/release/identity.mjs':input('../stage5/private/identity.mjs'),
 'lib/release/d1.mjs':input('../stage5/private/d1.mjs').split('// Trusted import only.')[0]
}
assert(!files['lib/release/d1.mjs'].includes('writerD1'))
for(const [p,src] of Object.entries(files))writeFileSync(file(p),src)
console.log('RC1 overlay:',Object.keys(files))
