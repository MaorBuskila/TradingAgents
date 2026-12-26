// No scheduler, external providers, deployment, or changes to the original archive.
import {spawn} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {copyFileSync,existsSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import assert from 'node:assert/strict'
import {loadPanel,market} from '../stage5/data.mjs'
import {readSession} from '../stage5/engine.mjs'
import {review} from '../stage5/index.mjs'
import {renderBrief} from '../stage5/ui.mjs'

process.umask(0o077)
const [prices,input,out,...dates]=process.argv.slice(2)
assert(process.env.LAB245_BASE && dates.length===5,'need pinned bridge and five exchange sessions')
assert(dates.every((d,i)=>/^\d{4}-\d\d-\d\d$/.test(d)&&(!i||d>dates[i-1])&&new Date(d).toISOString().slice(0,10)===d))
const run=join(out,'run')
mkdirSync(out)
mkdirSync(run)
const worker=fileURLToPath(new URL('./resume.mjs',import.meta.url))
const tsv=readFileSync(new URL('../stage5/sm063-latest.tsv',import.meta.url),'utf8')
function execute(day,mode){
  return new Promise((resolve,reject)=>{
    const child=spawn(process.execPath,[worker,prices,run,day,mode],{timeout:90000,stdio:['ignore','pipe','pipe']})
    let stdout='',stderr=''
    child.stdout.on('data',c=>stdout+=c)
    child.stderr.on('data',c=>stderr+=c)
    child.on('error',reject)
    child.on('close',(code,signal)=>{
      if(code!==(mode==='interrupt'?73:0)){
        writeFileSync(join(out,'error-'+child.pid+'.log'),stderr)
        return reject(Error(day+' '+mode+' failed '+(signal??code)+' see private log'))
      }
      try {resolve(mode==='interrupt'?null:JSON.parse(stdout))} catch(e){reject(e)}
    })
  })
}
function inspect(){
  const db=new DatabaseSync(join(run,'historical.sqlite'),{readOnly:true})
  try{
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok')
    return db.prepare('SELECT state,count(*) AS n FROM jobs GROUP BY state').all()
      .reduce((a,r)=>({...a,[r.state]:r.n}),{})
  }finally{db.close()}
}
const proof={type:'historical',liveSessions:0,scans:[],full:[],missing:[]}
let prior,universe,started=false
for(const day of dates){
  const rows=loadPanel(prices,day)
  const ranked=market(rows,day,universe).ranked
  universe??=rows.map(r=>r.symbol)
  assert.equal(new Set(ranked.map(r=>r.symbol)).size,50)
  if(prior)rows.forEach((row,i)=>assert.deepEqual(row.bars.slice(0,-1),prior[i].bars.slice(1),'nonconsecutive prices'))
  const again=market(loadPanel(prices,day),day,universe)
  assert.deepEqual(again.ranked,ranked)
  assert.throws(()=>market(rows.slice(1),day,universe))
  assert.throws(()=>market(rows,'1900-01-01',universe))
  prior=rows
  proof.scans.push({day,symbols:rows.length,bars:again.bars})
  const files=[day+'.json',day+'.choices.json']
  if(!files.some(p=>existsSync(join(input,p)))){
    assert(!started,'gap in replay archive')
    proof.missing.push(day)
    continue
  }
  started=true
  for(const name of files)copyFileSync(join(input,name),join(run,name))
  const reference=readSession(input,rows,day)
  const expected=reference.reports.reduce((sum,r)=>sum+r.report.trace.length,0)
  const start=performance.now()
  await execute(day,'interrupt')
  const state=inspect()
  assert.equal(state.claimed,1)
  assert.equal(state.ready,4)
  assert.equal(state.done??0,5*proof.full.length)
  assert(!existsSync(join(run,day,'brief.html')))
  assert.throws(()=>readSession(run,rows,day),/pending jobs/)
  const pair=await Promise.all([execute(day,'recover'),execute(day,'recover')])
  assert(pair.every(s=>s.count===5))
  assert.equal(pair[0].resumed+pair[1].resumed,1)
  assert.equal(pair[0].dispatched+pair[1].dispatched,4)
  assert.equal(1+pair[0].calls+pair[1].calls,expected)
  const before=readFileSync(join(run,day,'brief.html'))
  const repeat=await execute(day,'repeat')
  assert.deepEqual(repeat,{count:5,dispatched:0,resumed:0,calls:0})
  assert(before.equals(readFileSync(join(run,day,'brief.html'))))
  assert.deepEqual(inspect(),{done:5*(proof.full.length+1)})
  assert.deepEqual(readSession(run,rows,day),reference)
  const html=renderBrief(review(prices,run,day,tsv))
  assert(html===renderBrief(review(prices,input,day,tsv)),'brief drift')
  proof.full.push({day,reports:5,steps:expected,interruptions:1,recoveryProcesses:2,duplicateDispatches:0,ms:Math.round(performance.now()-start)})
}
assert(proof.full.length>=3,'insufficient archive')
writeFileSync(join(out,'summary.json'),JSON.stringify(proof,null,2),{flag:'wx'})
console.log(JSON.stringify(proof))
