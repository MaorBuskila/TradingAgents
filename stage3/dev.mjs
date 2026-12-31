import {evaluate} from '../upstream/src/compute/expression.ts'
import {Queue} from './queue.mjs'
import {scan} from './scan.mjs'
import {createHash} from 'node:crypto'
import {createServer} from 'node:http'
import {readFileSync} from 'node:fs'
import {page} from './ui.mjs'
import assert from 'node:assert/strict'

const universe='NVDA AAPL MSFT AMZN GOOGL META TSLA AVGO AMD INTC QCOM MU AMAT LRCX ADI TXN CSCO ORCL CRM IBM ADBE NFLX COST WMT HD NKE MCD SBUX KO PEP PG JNJ PFE MRK ABBV LLY UNH JPM BAC GS V MA XOM CVX CAT GE BA DIS CRH CTSH'.split(' ')
export const readPanel=dir=>universe.map(symbol=>{
  const r=JSON.parse(readFileSync(dir+'/'+symbol+'.json'))
  assert.equal(r.symbol,symbol)
  return r
})
const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex')
const auto='מה השתנה במחיר ובמחזור ביחס לימים הקודמים?'
export function report(row,question,prior){
  const {symbol,bars,source,basis,priceId}=row
  const {metrics:m,day,reasons}=scan([row])[0]
  const x=bars.map(b=>b.close),v=bars.map(b=>b.volume)
  const checks={changePct:'100*(x[-1]/x[-2]-1)',volumeRatio:'v[-1]/mean(v[-21:-1])'}
  for(const n of [20,50,100,200])checks['ma'+n]='mean(x[-'+n+':])'
  const evidence=Object.entries(checks).map(([key,expression])=>{
    const {value}=evaluate(expression,{x,v})
    assert(Number.isFinite(value)&&Math.abs(value-m[key])<1e-7,key)
    return {key,expression,value}
  })
  const f=n=>n.toFixed(2)
  const lines=['סקירה טכנית אוטומטית בלבד. מחיר סגירה '+f(m.close)+' דולר, שינוי יומי '+f(m.changePct)+'%.',
    'מחזור פי '+f(m.volumeRatio)+' מממוצע 20 הימים הקודמים.']
  if(/ממוצע|ma\d|sma/i.test(question)||question===auto)
    lines.push(...[20,50,100,200].map(n=>'ממוצע '+n+' ימים '+f(m['ma'+n])+'.'))
  if(/rsi|מומנטום|macd/i.test(question)||question===auto)
    lines.push('RSI '+f(m.rsi)+', MACD '+f(m.macd)+', קו איתות '+f(m.macdSignal)+'.')
  if(reasons.includes('breakout'))lines.push('הסגירה גבוהה משיא 20 הימים הקודמים ('+f(m.high20)+').')
  if(reasons.includes('breakdown'))lines.push('הסגירה נמוכה משפל 20 הימים הקודמים ('+f(m.low20)+').')
  if(m.volumeRatio<0.5)lines.push('המחזור נמוך ממחצית הממוצע. יש לבדוק את משך יום המסחר לפני הסקת מסקנות.')
  if(prior)lines.push('שינוי מול הדוח מ־'+prior.day+' הוא '+f(100*(m.close/prior.close-1))+'%.')
  if(question!==auto)lines.push('הבקשה עובדה לפי מדדים זמינים בלבד. אין כאן ניתוח חופשי של התזה או סיבות לתנועה.')
  return {symbol,day,question,summary:lines.join(' '),source:source+' · '+basis+' · '+day,
    priceId,close:m.close,previousClose:x.at(-2),reasons,evidence,trading_approved:false,credits:0}
}
export function create(rows,path){
  assert.deepEqual(rows.map(r=>r.symbol).sort(),[...universe].sort())
  const ranked=scan(rows)
  const calendar=digest(rows[0].bars.map(b=>b.day))
  for(const r of rows){
    assert(r.source==='Alpaca SIP'&&r.basis==='raw'&&r.currency==='USD'&&r.timeframe==='1Day')
    assert.equal(digest(r.bars.map(b=>b.day)),calendar)
    assert(r.bars.every(b=>![0,6].includes(new Date(b.day).getUTCDay())))
  }
  const q=new Queue(path)
  q.db.exec('CREATE TABLE IF NOT EXISTS s3_inputs(id TEXT PRIMARY KEY, body TEXT)')
  function ask(symbol,question,priority=100){
    const row=rows.find(r=>r.symbol===symbol)
    assert(row&&typeof question==='string'&&question.trim()&&question.length<=500)
    question=question.trim()
    const id=digest([row,question])
    q.db.prepare('INSERT OR IGNORE INTO s3_inputs VALUES(?,?)').run(id,JSON.stringify(row))
    return q.enqueue({id,symbol,day:row.bars.at(-1).day,question,priority})
  }
  function tick(limit=5){
    let count=0
    while(count<limit){
      const job=q.claim()
      if(!job)break
      const row=JSON.parse(q.db.prepare('SELECT body FROM s3_inputs WHERE id=?').get(job.id).body)
      assert.equal(digest([row,job.question]),job.id)
      const prior=q.history(job.symbol).find(r=>r.day<job.day)
      q.finish(job,report(row,job.question,prior))
      count++
    }
    return count
  }
  const schedule=()=>ranked.filter(r=>r.score>=2).slice(0,5)
    .reduce((n,r)=>n+ask(r.symbol,auto,r.score),0)
  const state=()=>({ranked,history:Object.fromEntries(universe.map(s=>[s,q.history(s)]))})
  const server=createServer(async(req,res)=>{
    const host='127.0.0.1:'+server.address().port
    res.setHeader('Cache-Control','no-store')
    if(req.headers.host!==host||req.headers.origin&&req.headers.origin!=='http://'+host)return res.writeHead(403).end()
    try{
      if(req.method==='GET'&&req.url==='/')return res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'}).end(page())
      if(req.method==='GET'&&req.url==='/api')return res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify(state()))
      if(req.method==='POST'&&req.url==='/ask'&&req.headers['content-type']==='application/json'){
        let body=''
        req.setEncoding('utf8')
        for await(const part of req){body+=part;assert(body.length<=4096)}
        const {symbol,question}=JSON.parse(body)
        const added=ask(symbol,question)
        return res.writeHead(202).end(JSON.stringify({added}))
      }
      res.writeHead(404).end()
    }catch{res.writeHead(400).end()}
  })
  return {server,tick,state,schedule,ask,close:()=>{server.close();q.close()}}
}
if(import.meta.main){
  const app=create(readPanel(process.argv[2]),process.argv[3])
  app.schedule()
  app.tick()
  app.server.listen(0,'127.0.0.1',()=>console.log('http://127.0.0.1:'+app.server.address().port))
  setInterval(()=>app.tick(),1000)
}
