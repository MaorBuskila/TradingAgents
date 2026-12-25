import {run} from './bridge.mjs'
import {mkdtemp,readFile,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {setTimeout as sleep} from 'node:timers/promises'
const dir=await mkdtemp(join(tmpdir(),'ta-host-'))
console.log(dir)
console.log(await run(async(request,n,signal)=>{
  await writeFile(join(dir,n+'.request.json'),JSON.stringify(request,null,2),{mode:0o600})
  console.log('Waiting for '+n+'.reply.json')
  for(let i=0;i<480;i++){
    signal?.throwIfAborted()
    try{return JSON.parse(await readFile(join(dir,n+'.reply.json'),'utf8'))}
    catch(e){if(e.code!=='ENOENT')throw e}
    await sleep(250)
  }
  throw Error('Timed out waiting for host')
}))
