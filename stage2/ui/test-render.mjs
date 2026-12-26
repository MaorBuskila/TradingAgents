import test from 'node:test'
import assert from 'node:assert/strict'
import {render} from './render.mjs'

const fixture = {symbol:'NVDA', question:'<script>malicious()</script>', summary:'sample',
  trading_approved:false, evidence:[{id:'abc', label:'sample', source:'javascript:alert(1)'}]}
test('stock reports have isolated fragments and escape text', ()=>{
  const html = render([fixture,{...fixture,symbol:'MSFT'}])
  assert.match(html,/href="#stock-MSFT"/)
  assert.match(html,/id="stock-NVDA"/)
  assert.match(html,/&lt;script&gt;/)
  assert.doesNotMatch(html,/<script|href="javascript:|<iframe/)
})
test('missing and conflicting reports fail closed', ()=>{
  assert.match(render([]), /אין דוחות/)
  assert.throws(()=>render([fixture,fixture]))
  assert.throws(()=>render([{...fixture,symbol:'<h1>'}]))
  for (const patch of [{trading_approved:true},{evidence:[]},{evidence:[{...fixture.evidence[0],symbol:'MSFT'}]}])
    assert.doesNotMatch(render([{...fixture,...patch}]),/<article>/)
})
test('real five-stock replay isolates sources and selected ticker',async()=>{
  const {loadData,ciks} = await import('../data.mjs')
  const {research} = await import('../engine.mjs')
  const reports = await Promise.all(Object.keys(ciks).map(symbol=>research(loadData(symbol),'test')))
  const sections = render(reports).split('<div class="stock"').slice(1)
  assert.equal(sections.length,5)
  for (const [i,section] of sections.entries()) {
    const {symbol,evidence} = reports[i]
    assert.ok(section.startsWith(' id="stock-'+symbol+'"'))
    assert.ok(section.includes('aria-current="page">'+symbol+'</a>'))
    assert.match(section,/חישוב קבוע/)
    for (const e of evidence) assert.ok(section.includes('href="'+e.source+'"'))
    for (const other of reports.filter(r=>r.symbol!==symbol)) {
      assert.ok(section.includes('href="#stock-'+other.symbol+'"'))
      for (const e of other.evidence) assert.ok(!section.includes('href="'+e.source+'"'))
    }
  }
})

test('development dashboard reuses research pages and handles missing reports', async()=>{
  const {renderLab} = await import('./lab.mjs')
  const html = renderLab([fixture, {symbol:'MSFT'}])
  assert.match(html,/href="\/">מעבדת שלב 1/)
  assert.match(html,/class="report" aria-label="NVDA" href="#stock-NVDA"/)
  assert.match(html,/href="#overview">כל המניות/)
  assert.doesNotMatch(html,/<script|<form|<iframe|class="report" aria-label="MSFT"/)
  assert.match(html,/אין דוח מאומת להצגה/)
  assert.match(renderLab([]),/טרם התקבלו דוחות/)
  assert.throws(()=>renderLab([{symbol:'" onclick="malicious()'}]))
})
