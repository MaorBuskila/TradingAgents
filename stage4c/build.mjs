import {createRequire} from 'node:module'
import {readFileSync} from 'node:fs'
import {resolve,dirname} from 'node:path'
import {fileURLToPath} from 'node:url'
import {bind} from './bind.mjs'
const here=dirname(fileURLToPath(import.meta.url))
const require=createRequire(import.meta.url)
const esbuild=require('esbuild')
export async function build(root,modified){
 const app=resolve(root,'app')
 const code=readFileSync(resolve(app,'WatchCenter.tsx'),'utf8')
 const compiled=await esbuild.build({
  stdin:{contents:modified?bind(code):code,resolveDir:app,loader:'tsx'},
  bundle:true,platform:'node',write:false,format:'cjs',jsx:'automatic',external:['react','react-dom','react/*'],
  nodePaths:(process.env.NODE_PATH||'').split(':'),loader:{'.css':'empty'},
  plugins:[{name:'private-dev',setup(b){
    b.onResolve({filter:/^\.\/Preview$/},()=>({path:resolve(here,'Preview.tsx')}))
    b.onResolve({filter:/^\.\/DailyReview$/},()=>({path:resolve(here,'../stage4a/DailyReview.tsx')}))
  }}]})
 const mod={exports:{}}
 new Function('module','exports','require',compiled.outputFiles[0].text)(mod,mod.exports,require)
 return mod.exports.default
}
