// Apply the exact UI stack to a disposable, client-only checkout.
import {createRequire} from 'node:module'
import {execFileSync} from 'node:child_process'
import {mkdtempSync,rmSync,readFileSync,mkdirSync,copyFileSync,symlinkSync,readdirSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,resolve,dirname} from 'node:path'
import {fileURLToPath} from 'node:url'
import assert from 'node:assert/strict'
import {loadPanel} from '../data.mjs'
import {readSession} from '../engine.mjs'

const [checkout,prices,ledger]=process.argv.slice(2)
assert(checkout && prices && ledger,'Usage: node stage5/worker/check.mjs DEV_SOURCES PRICES PRIVATE_LEDGER')
const root=resolve(checkout)
const patch=fileURLToPath(new URL('./combined.patch',import.meta.url))
const input=readFileSync(patch,'utf8')
const work=mkdtempSync(join(tmpdir(),'stage5-ui-'))
const run=(cmd,args)=>execFileSync(cmd,args,{cwd:work,encoding:'utf8'})
const hash=p=>run('git',['hash-object',p]).trim()
const copy=p=>{
  mkdirSync(dirname(join(work,p)),{recursive:true})
  copyFileSync(join(root,p),join(work,p))
}
try{
 const manifest=[...input.matchAll(/^diff --git a\/(app\/[\w.]+|tests\/[\w.]+) b\/\1\n(?:new file mode 100644\n)?index ([a-f0-9]{40})\.\.([a-f0-9]{40})/gm)]
 assert.equal(manifest.length,16)
 for(const [,path,before] of manifest)if(!/^0+$/.test(before)){
   copy(path)
   assert.equal(hash(path),before,path+' changed')
 }
 copy('lib/alpaca/adapter.mjs')
 run('git',['apply','--check',patch])
 run('git',['apply',patch])
 for(const [,path,,after] of manifest)assert.equal(hash(path),after,path+' mismatched')
 for(const file of ['benchmarkCoverage.ts','researchFreshness.ts','chartWindow.ts'])
  assert.equal(hash('app/'+file),hash(fileURLToPath(new URL('../ui/'+file,import.meta.url))))
 assert.equal(hash('app/DailyReview.tsx'),hash(fileURLToPath(new URL('../../stage4a/DailyReview.tsx',import.meta.url))))
 const tests=run(process.execPath,['--test',...readdirSync(join(work,'tests')).map(f=>'tests/'+f)])
 assert.match(tests,/pass 23\b/)
 symlinkSync(join(root,'node_modules'),join(work,'node_modules'),'dir')
 run('node_modules/.bin/tsc',['--noEmit','--jsx','react-jsx','--module','esnext','--target','es2022','--moduleResolution','bundler','--allowJs','--skipLibCheck','--strict','app/Study.tsx'])
 const local=createRequire(join(work,'entry.cjs'))
 const esbuild=local('esbuild')
 const options={absWorkingDir:work,bundle:true,jsx:'automatic',logLevel:'silent'}
 await esbuild.build({...options,entryPoints:{components:'app/Study.tsx',style:'app/study.css'},platform:'browser',outdir:'web'})
 await esbuild.build({...options,entryPoints:['app/Study.tsx'],platform:'node',external:['react','react/*'],outfile:'ui.cjs',loader:{'.css':'empty'}})
 const {default:Legacy,HistoricalStudy}=local('./ui.cjs')
 const {createElement}=local('react')
 const {renderToStaticMarkup}=local('react-dom/server')
 const render=(view,props)=>renderToStaticMarkup(createElement(view,props))
 assert.match(render(Legacy,{}),/ta-chart/)
 const days=readdirSync(ledger).filter(d=>/^\d{4}-\d\d-\d\d$/.test(d)).sort()
 assert(days.length>=3)
 let count=0
 for(const day of days){
   const panel=loadPanel(prices,day)
   const {reports}=readSession(ledger,panel,day)
   for(const {symbol,sources,summary,report} of reports){
     const {limitations,evidence,trace}=report
     const daily={day,reports:[{day,symbol,sources,summary,report:{limitations,evidence,trace}}]}
     const series={symbol,bars:panel.find(r=>r.symbol===symbol).bars}
     const props={daily,symbol,series,expectedDay:day}
     const html=render(HistoricalStudy,props)
     assert(html.includes('מחקר v24')&&html.includes(day)&&html.includes('st-chart-controls'))
     assert(sources.length>0&&sources.every(s=>html.includes(s)))
     assert(!html.includes('sr-card')&&!html.includes('12 סוכנים'))
     for(const mismatch of [{expectedDay:'1900-01-01'},{symbol:'ZZZZ'},{series:{...series,symbol:'ZZZZ'}},{daily:{...daily,reports:[...daily.reports,...daily.reports]}}]){
       const rejected=render(HistoricalStudy,{...props,...mismatch})
       assert(rejected.includes('role="status"')&&!rejected.includes('st-chart-controls')&&!rejected.includes('www.sec.gov'))
     }
     count++
   }
 }
 console.log({files:manifest.length,unit:23,typescript:true,browserBundle:true,legacySSR:true,dailySSR:count,rejections:count*4})
}finally{
 rmSync(work,{recursive:true,force:true})
}
