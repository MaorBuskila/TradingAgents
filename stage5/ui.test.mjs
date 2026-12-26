import { test } from 'node:test'
import assert from 'node:assert/strict'
import { renderBrief } from './ui.mjs'

const date = '2026-12-23'
const sample = {
  symbol:'TEST', day:date, role:'בתיק', summary:'סיכום [e1]',
  evidence:[{id:'e1', label:'דיווח', source:'https://www.sec.gov/filing', day:date, value:0, unit:'%'}],
  trace:[{name:'filing', reason:'בדיקת דוח'}], limitations:['מדגם קצר'],
  smartMoney:'דיווח היסטורי', closes:Array.from({length:300}, (_,i)=>i+1)
}
const page = (fields={})=>renderBrief({date,reports:[{...sample,...fields}],scanned:50})
test('day-bound report links, zero evidence, routing, limitations and optional context',()=>{
  const html=page()
  for(const target of ['#stock-TEST','id="stock-TEST"',date,'נסרקו 50','[e1]','0 %','https://www.sec.gov/filing',
    'בדיקת דוח','מדגם קצר','דיווח היסטורי','ללא אישור מסחר']) assert.ok(html.includes(target),target)
  assert.ok(!page({smartMoney:null}).includes('Smart Money'))
  assert.throws(()=>page({day:'2026-12-24'}))
  assert.throws(()=>page({symbol:'" onclick="x'}))
  assert.throws(()=>renderBrief({date,reports:[sample,sample]}))
})
test('PR 9 chart computes long averages from hidden history and labels colors',()=>{
  const html=page()
  for(const text of ['#ffffff">MA20 <bdi>290.50','#45d477">MA50 <bdi>275.50',
    '#ffa63e">MA100 <bdi>250.50','#ff5252">MA200 <bdi>200.50']) assert.ok(html.includes(text),text)
  assert.doesNotMatch(page({closes:Array(199).fill(90)}),/MA200|NaN/)
  assert.doesNotMatch(page({closes:[90,null,80]}),/<svg/)
})
test('untrusted text is inert, source links restricted to HTTPS',()=>{
  const bad='<script>alert(1)</script>'
  const html=page({summary:bad,smartMoney:bad,role:bad,trace:[{name:bad,task:bad}],
    evidence:[bad,{title:bad,url:'javascript:alert(1)'},{title:bad,url:'https://a:b@example.org'}]})
  assert.doesNotMatch(html,/<script|href="javascript|href="https:/i)
  assert.match(html,/&lt;script&gt;/)
})
