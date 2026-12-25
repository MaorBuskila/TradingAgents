import test from 'node:test'
import assert from 'node:assert/strict'
import worker from '../../cloud243/index.mjs'
import {decisionSample} from '../../p0/memory/decisions.mjs'

test('MCP recovery after lost commit response, stale request and duplicate decision', async () => {
  const ledger = new Map()
  let drop = true, writes = 0
  const BUCKET = {
    async get(key) {
      const item = ledger.get(key)
      return item && {etag:item.etag, json:async()=>JSON.parse(item.data)}
    },
    async put(key,data,{onlyIf}) {
      if (ledger.get(key)?.etag !== onlyIf.etagMatches) return null
      const item = {etag:String(++writes),data}
      ledger.set(key,item)
      if (drop) {drop=false; throw Error('simulated response lost after persistence')}
      return item
    }
  }
  const read = () => JSON.parse([...ledger.values()][0].data)
  async function call(revision, choice) {
    const args = {run:'resume29',action:choice?'step':'read',revision,choice_json:JSON.stringify(choice)}
    const req = new Request('https://fixture.invalid/mcp',{method:'POST',body:JSON.stringify({
      id:1,jsonrpc:'2.0',method:'tools/call',params:{name:'nvda243_research',arguments:args}
    })})
    const {result} = await (await worker.fetch(req,{BUCKET})).json()
    return result.isError ? result.content[0].text : JSON.parse(result.content[0].text)
  }
  const first = {name:'calc',args:{expression:'3*4'}}
  assert.match(await call(0,first),/simulated response lost/)
  const row=read().rows[0]
  assert.equal(row.id,'e1')
  assert.equal(row.provenance.source,'computed')
  assert.equal((await call()).revision,1)
  assert.equal((await call(0,first)).rejected,true)
  assert.equal(writes,1)
  const next = {name:'calc',args:{expression:'x+1',values:{x:{ref:'e1',path:'value'}}}}
  const race=await Promise.all([call(1,next),call(1,next)])
  assert.equal(race.filter(v=>v.rejected).length,1)
  assert.deepEqual(read().rows[0],row)
  assert.equal(read().rows[1].payload.value,13)
  assert.match(await call(2,{text:'Wait [e3]'}),/valid/)
  assert.equal((await call(2,{text:'Wait [e1] [e2]'})).status,'completed')
  assert.equal(writes,3)
  assert.deepEqual(read().rows.map(r=>r.id),['e1','e2'])
  const d={kind:'decision',id:'resume29.3',answer:read().history.at(-1).answer}
  const restored=JSON.parse(JSON.stringify(d))
  assert.deepEqual(decisionSample([d,restored]),{decisions:[d],duplicates:1})
  assert.throws(()=>decisionSample([d,{...restored,answer:'changed'}]),/Conflicting/)
})
