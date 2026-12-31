import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync, writeFileSync, mkdtempSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {market, loadPanel, smartMoney} from './data.mjs'

const tsv = readFileSync(new URL('./sm063-latest.tsv', import.meta.url), 'utf8')
const day = '2026-12-24'
const bars = Array.from({length:301}, (_,i) => ({
  day: new Date(Date.parse(day) + (i-299)*86400000).toISOString().slice(0,10),
  open:10, high:12, low:9, close:11, volume:1000
}))
const rows = Array.from({length:50}, (_,i) => ({
  symbol:String.fromCharCode(65+Math.floor(i/26),65+i%26), priceId:'test-'+i,
  source:'Alpaca SIP', basis:'raw', currency:'USD', timeframe:'1Day', bars:bars.slice(0,300)
}))
test('market requires exact coverage, raw basis, distinct snapshots and requested close', () => {
  const symbols = rows.map(r => r.symbol)
  assert.equal(market(rows,day,symbols).ranked.length,50)
  assert.throws(() => market(rows,day,symbols.slice(1)),/universe mismatch/)
  assert.throws(() => market(rows.slice(1),day))
  assert.throws(() => market(rows,'2026-12-23'),/unexpected market session/)
  for (const patch of [{priceId:'test-2'}, {basis:'adjusted'}, {bars:bars.slice(1)}]) {
    assert.throws(() => market([{...rows[0],...patch},...rows.slice(1)],day))
  }
})
test('historical replay excludes future bars and events, rejects mislabelled files', t => {
  const dir = mkdtempSync(join(tmpdir(),'panel-'))
  t.after(() => rmSync(dir,{recursive:true,force:true}))
  for(const r of rows) writeFileSync(join(dir,r.symbol+'.json'), JSON.stringify({...r,bars,events:[{}]}))
  assert.deepEqual(loadPanel(dir,day),rows)
  writeFileSync(join(dir,'AA.json'),JSON.stringify(rows[1]))
  assert.throws(() => loadPanel(dir,day),/mislabelled/)
})
test('public SM-006.3 Q3 snapshot reproduces 20 positions, 111 votes; no score input', () => {
  const {status,bySymbol} = smartMoney(tsv,day)
  assert.equal(status,'available')
  assert.equal(Object.keys(bySymbol).length,20)
  assert.equal(Object.values(bySymbol).reduce((sum,r)=>sum+r.voters,0),111)
  assert.deepEqual(bySymbol.NVDA,{voters:8,newPositions:3})
})
test('undated substitution, missing evidence and wrong quarters disclose no votes', () => {
  for (const [input,date,status] of [[undefined,day,'missing'],[tsv+'X',day,'unverified'],
    [tsv,'2026-11-19','future'],[tsv,'2027-02-20','stale'],[tsv,'2026-11-31','unverified']]) {
    assert.deepEqual(smartMoney(input,date),{status,quarter:'2026Q3',bySymbol:{}})
  }
})
