// Node 24 after npm run build in upstream. No network. SOFI_RAW_JSON is an
// optional private Tauric SecStatementResponse, never a credential or URL.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {test} from 'node:test'
import {tauricProvider} from '../../upstream/dist/data/tauric/provider.js'
import {statementsTool} from '../../upstream/dist/tools/statements.js'

const {filing:f} = JSON.parse(readFileSync(new URL('../p028/bank.json',import.meta.url)))
const fy = f.periods[0]
const cik = f.cik.padStart(10,'0') // Tauric SecLineSource uses ten digits
const period = {start:fy.start,end:fy.end}
const value = fy.total_net_revenue
const concept = f.total_concept
const unit = {currency:'USD',kind:'currency',multiplier:1,per:null,measure:null}
const request = {symbol:'SOFI',statement:'income_statement',period_type:'annual',periods:3}

// Synthetic transport populated from a real SEC filing. Not a Tauric capture.
function fixture() {
  const source = {cik,accession:f.accession,form:f.form,accepted_at:f.accepted_at,
    via:null,concept,period:{...period},role:null,value,field_states:{}}
  const line = {line:'Revenue',value,unit:{...unit},unit_as_filed:'USD',period:{...period},
    concepts:[concept],derivation:'filed',sources:[source],field_states:{}}
  return {statement:request.statement,period_type:'annual',view:'continuity',
    instrument:{key:'security:SOFI'},registrants:[{cik,complete:true}],
    data:[{period_end:fy.end,lines:[line]}],next_cursor:null}
}

function one(rows) {
  assert.equal(rows.length,1)
  return rows[0]
}

async function check(raw) {
  // Validate fields discarded by statementOf before trusting its output.
  assert.equal(raw.instrument.key,'security:SOFI')
  assert.equal(raw.statement,request.statement)
  assert.equal(raw.period_type,'annual')
  assert.equal(raw.view,'continuity')
  assert.equal(one(raw.registrants.filter(r=>r.cik===cik)).complete,true)
  const row = one(raw.data.filter(p=>p.period_end===fy.end))
  const line = one(row.lines.filter(l=>l.line==='Revenue'))
  assert.deepEqual(line.period,period)
  assert.deepEqual(line.concepts,[concept])
  assert.deepEqual(line.unit,unit)
  assert.equal(line.derivation,'filed')
  assert.deepEqual(line.field_states,{})
  const src = one(line.sources)
  assert.deepEqual(src.period,period)
  assert.equal(src.role,null)
  assert.equal(src.value,value)
  assert.equal(src.concept,concept)
  assert.deepEqual(src.field_states,{})

  let calls=0
  const provider = tauricProvider({async statement(symbol,query){
    calls++
    assert.equal(symbol,'SOFI')
    assert.deepEqual(query,{statement:request.statement,period_type:'annual',limit:3})
    return raw
  }})
  const tool = statementsTool({async statement(...args){
    const data = await provider.capabilities.statements.statement(...args)
    const mapped = one(data.periods.filter(p=>p.period_end===fy.end))
    const revenue = one(mapped.lines.filter(l=>l.line==='Revenue'))
    assert.equal(revenue.value,value)
    assert.equal(revenue.period_start,fy.start)
    assert.equal(revenue.unit,'USD')
    const s = one(revenue.sources)
    assert.equal(s.cik,cik)
    assert.equal(s.predecessor,false)
    assert.equal(s.accession,f.accession)
    assert.equal(s.form,f.form)
    assert.equal(Date.parse(s.accepted_at),Date.parse(f.accepted_at))
    return {data,source:provider.name,notes:[],after:[]}
  }})
  const result = await tool.run(tool.input.parse(request),{signal:new AbortController().signal})
  const output = tool.output.parse(result.payload)
  assert.equal(calls,1)
  assert.equal(output.period_type,'annual')
  const shown = one(output.periods.filter(p=>p.end===fy.end))
  assert.equal(shown.start,fy.start)
  assert.ok(shown.filings.some(s=>s.startsWith('10-K '+f.accession+' ')))
  assert.equal(one(shown.lines.filter(l=>l.line==='Revenue')).value,value)
}

test('SOFI FY2025 SEC fixture through compiled provider and statement tool',()=>check(fixture()))
for (const [name,mutate] of Object.entries({
  'period and issuer':[
    r=>r.period_type='quarterly',r=>r.instrument.key='security:OTHER',
    r=>r.registrants[0].complete=false,r=>r.data[0].period_end='2024-12-31',
    (_,l)=>l.period.start='2025-10-01',(_,l)=>l.period.end='2025-09-30',
    (_,l,s)=>s.period.start='2025-10-01'],
  'basis and units':[
    (_,l)=>l.value=fy.contracts,(_,l)=>l.value=value-fy.credit_loss_provision,
    (_,l)=>l.unit.multiplier=1000,(_,l)=>l.unit_as_filed='EUR',
    (_,l)=>l.concepts=['us-gaap:Revenues'],(_,l,s)=>s.value=fy.contracts],
  'provenance':[
    (_,l,s)=>delete s.accession,(_,l,s)=>s.accession='wrong',(_,l,s)=>s.via={cik},
    (_,l,s)=>s.cik='0000000001',(_,l,s)=>s.form='10-Q',(_,l,s)=>s.accepted_at=null,
    (_,l,s)=>s.field_states.accepted_at={reason:'acceptance_time_uncertain'},
    (_,l,s)=>l.sources.push(s),(r,l)=>r.data[0].lines.push(l)]
})) test('reject wrong '+name,async()=>{
  for (const change of mutate) {
    const r=fixture(),l=r.data[0].lines[0]
    change(r,l,l.sources[0])
    await assert.rejects(check(r),{code:'ERR_ASSERTION'})
  }
})

test('private raw Tauric capture through provider and statement tool',
  {skip:process.env.SOFI_RAW_JSON?false:'No SOFI_RAW_JSON. Live provider unverified.'},
  ()=>check(JSON.parse(readFileSync(process.env.SOFI_RAW_JSON,'utf8'))))
