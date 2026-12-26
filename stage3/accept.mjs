import {checkUI} from "./dom.mjs"
import {create,readPanel} from './dev.mjs'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {once} from 'node:events'
const dir=mkdtempSync(tmpdir()+'/dev50-')
const rows=readPanel(process.argv[2])
const db=dir+'/dev.sqlite'
assert.throws(()=>create(rows.slice(1),db))
assert.throws(()=>create(rows.map((r,i)=>i?r:{...r,source:'unknown'}),db))
const question='מה מצב הממוצעים ו־RSI?'
let app=create(rows.map(r=>({...r,bars:r.bars.slice(0,-1)})),db)
try{
  for(const r of rows)app.ask(r.symbol,question)
  assert.equal(app.tick(50),50)
  app.close()
  app=create(rows,db)
  const scheduled=app.schedule()
  assert.equal(app.schedule(),0)
  app.server.listen(0,'127.0.0.1')
  await once(app.server,'listening')
  const base='http://127.0.0.1:'+app.server.address().port
  const post=symbol=>fetch(base+'/ask',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({symbol,question})})
  assert.match(await (await fetch(base)).text(),/תדריך הבוקר/)
  assert.equal((await post('UNKNOWN')).status,400)
  for(const {symbol} of rows){
    const res=await post(symbol)
    assert.equal(res.status,202)
    assert.equal((await res.json()).added,1)
    assert.equal((await (await post(symbol)).json()).added,0)
  }
  assert.equal(app.tick(3),3)
  app.close()
  app=create(rows,db)
  assert.equal(app.tick(100),47+scheduled)
  assert.equal(app.tick(),0)
  app.server.listen(0,'127.0.0.1')
  await once(app.server,'listening')
  const url='http://127.0.0.1:'+app.server.address().port
  await checkUI(url)
  assert.equal(app.tick(),0)
  const {ranked,history}=await (await fetch(url+'/api')).json()
  assert.equal(ranked.length,50)
  for(const {symbol,bars,priceId} of rows){
    const records=history[symbol].filter(r=>r.question===question)
    assert.equal(records.length,2)
    assert.equal(records[0].close,bars.at(-1).close)
    assert.equal(records[1].close,bars.at(-2).close)
    assert(records[0].summary.includes(records[1].day))
    for(const r of history[symbol]){
      assert.equal(r.symbol,symbol)
      assert.equal(r.priceId,priceId)
      assert.equal(r.evidence.length,6)
      assert.equal(r.credits,0)
      assert.equal(r.trading_approved,false)
    }
  }
  console.log({reports:Object.values(history).flat().length,scheduled,top:ranked.slice(0,scheduled).map(r=>r.symbol),day:ranked[0].day})
}finally{app.close();rmSync(dir,{recursive:true,force:true})}
