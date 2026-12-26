// Offline audit only. Run with LAB245_BASE pointing at the trusted private
// Stage 2 Worker. Use its original createEngine bridge and in-memory transport.
// No SDK keys or network calls. Do not store the private Worker in the repo.
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
import {validate} from './reports.mjs'

let loaded
async function loadBridge(path){
  assert(path,'LAB245_BASE must point to the private Stage 2 Worker')
  const src=readFileSync(path,'utf8')
  assert.equal(createHash('sha256').update(src).digest('hex'),
    'bb64afb08b26b4c23e6f96b155cbe9197df37052f72c7d9fc8d0908577d92453','unrecognized Worker')
  const start=src.indexOf('return lab(pDe,{advance:U0,specialists:Qs},')
  const end=src.indexOf('})();export default stageTwoPrivate;',start)
  assert(start>0 && end>start)
  const code=src.slice(0,start)+'return {advance:U0,specialists:Qs,catalog,cited}'+src.slice(end)
  return (await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'))).default
}

export async function replay(raw,bars){
  assert(Array.isArray(bars))
  const {report}=validate(raw,raw.symbol,raw.day,bars)
  const {symbol,day,question,trace,evidence,summary}=report
  const bridge=await (loaded??=loadBridge(process.env.LAB245_BASE))
  const market=bridge.catalog({bars:bars.slice(-50),day,source:'Alpaca SIP',filing:{}})
  let state=null
  for(const [i,{name,agent,task}] of trace.entries()){
    const e=evidence[i]
    let action
    if(name==='finish'){
      assert.equal(i,evidence.length)
      action={text:bridge.cited(summary,evidence)}
    } else if(name==='delegate'){
      assert(bridge.specialists.includes(agent))
      assert.deepEqual(e.refs,evidence.slice(0,i).map(row=>row.id))
      action={name,args:{agent,task,evidence:e.refs},report:bridge.cited(e.value,evidence.slice(0,i))}
    } else if(name==='filing'||name==='yoy'){
      // Archived filing values only. The lab does not export the raw prior
      // year inputs. This step checks transport, not SEC arithmetic.
      action={name:'calc',args:{expression:'archived',values:{archived:e.value}}}
    } else {
      const {expression,values}=market[name]
      assert.equal(expression,e.expression)
      action={name:'calc',args:{expression,values}}
    }
    const result=await bridge.advance(state,i?'Continue from evidence.':symbol+' '+question,action)
    const {checkpoint,rows}=result
    assert.equal(checkpoint.restore.turns,i+1)
    assert.equal(rows.length,i+(e?1:0))
    if(!e) assert.equal(result.answer,summary)
    else {
      const row=rows.at(-1)
      assert.equal(row.id,e.id)
      if(name==='delegate'){
        assert.equal(row.tool,'run_agent')
        assert.equal(result.delegation.agent,agent)
        assert.equal(row.payload.status,'completed')
        assert.equal(row.payload.report,e.value)
      } else {
        assert.equal(row.tool,'calc')
        assert.equal(row.payload.expression,action.args.expression)
        assert(Math.abs(row.payload.value-e.value)<1e-7)
      }
    }
    state=structuredClone({checkpoint,rows})
  }
  return report
}
