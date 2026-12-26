import {test} from 'node:test'
import assert from 'node:assert/strict'
import {portfolio} from './portfolio.mjs'

const saved = '2024-06-10T11:45:23.123Z'
const cutoff = '2024-06-10T20:00:00Z'
const position = (symbol,value=1,needsCheck=false) => ({symbol,value,needsCheck,quantity:null})
const accounts = [{positions:[position('AAA'),position('BBB',0),position('CCC',1,true)]},
  {positions:[position('AAA'),position('123'),position('DDD'),position('EEE',-1)]}]
const raw = JSON.stringify({accounts,pending:[]})
const ok = {holdings:['AAA','DDD'],effectiveAt:saved}

function reader(change=()=>{}) {
  return async ({table_name,offset,limit}) => {
    assert.equal(limit,25)
    assert.equal(offset,0)
    const draft = table_name === 'portfolio_draft'
    if (!draft) assert.equal(table_name,'portfolio_edits')
    const response = {table_name,offset,has_more:false,
      model_projection:{next_offset:null,truncated:false,omitted_rows:0,omitted_columns:0,truncated_values:0},
      rows:draft?[{id:'primary',created:saved,original:raw}]:[]}
    change(response,draft)
    return response
  }
}

test('filters flagged, zero, negative and domestic positions, ignores missing units',async()=>{
  assert.deepEqual(await portfolio(reader(),saved),ok)
})

test('blocks future, invalid or ambiguous availability', async()=>{
  for(const at of ['2024-06-10T11:45:23Z','2024-06-10','2024-06-31T00:00:00Z',null])
    await assert.rejects(portfolio(reader(),at))
})

test('blocks edits, paging, omitted fields and ambiguous drafts',async()=>{
  for(const alter of [
    (r,d)=>{if(!d)r.rows.push({})}, (r,d)=>{if(d)r.rows.push(r.rows[0])},
    r=>r.has_more=true,r=>r.model_projection.omitted_columns++,
    r=>r.model_projection.omitted_rows++,r=>r.table_name='unknown',
    (r,d)=>{if(d)r.rows[0].original='{}'}
  ]) await assert.rejects(portfolio(reader(alter),cutoff))
})

test('allows clipped pending list only after complete accounts',async()=>{
  function clipped(prefix) {
    return reader((r,d)=>{
      if(!d)return
      r.rows[0].original=prefix+'… [truncated for model]'
      Object.assign(r.model_projection,{truncated:true,truncated_values:1})
    })
  }
  assert.deepEqual(await portfolio(clipped(raw.slice(0,-2)),cutoff),ok)
  await assert.rejects(portfolio(clipped(raw.slice(0,60)),cutoff))
  await assert.rejects(portfolio(clipped(raw.slice(0,60)+',"pending":['),cutoff))
})
