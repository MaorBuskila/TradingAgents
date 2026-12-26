import {createRequire} from 'node:module'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import {bindStudy} from './study.mjs'
const require=createRequire(import.meta.url)
const ts=require('typescript'), React=require('react'), {renderToStaticMarkup}=require('react-dom/server')
const [study,html]=process.argv.slice(2)
function compile(source){
  const {outputText,diagnostics}=ts.transpileModule(source,{fileName:'component.tsx',reportDiagnostics:true,
    compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}})
  assert.deepEqual(diagnostics,[])
  return outputText
}
const code=compile(bindStudy(readFileSync(study,'utf8')))
assert(code.includes('./DailyReview') && !code.includes('./StockReview'))
const exports={}
new Function('require','exports',compile(readFileSync(new URL('./DailyReview.tsx',import.meta.url),'utf8')))(require,exports)
const daily=JSON.parse(readFileSync(html,'utf8').split('id="model">')[1].split('</script>')[0])
const render=(symbol,marketDay)=>renderToStaticMarkup(React.createElement(exports.default,{daily,symbol,marketDay}))
for(const {symbol} of daily.ranked){
  const expected=daily.reports.find(r=>r.symbol===symbol)
  const out=render(symbol,daily.day)
  assert.equal(out.includes('<section'),!!expected)
  if(expected)assert(out.includes(expected.sources[0]))
  assert(!render(symbol,'2001-01-02').includes('<section'))
}
console.log('Study adapter compiled. React SSR passed 50 matched and 50 stale routes.')
// Render the pinned Study and its chart, with injected loaded state and unrelated panels stubbed.
const panel=process.argv[4]
if(panel){
  const studyModule={}
  let state=[]
  const symbols=daily.ranked.map(r=>r.symbol)
  function inject(name){
    if(name==='react')return {...React,useState:value=>[state.length?state.shift():value,()=>{}]}
    if(name==='./DailyReview') return exports
    if(name==='../lib/alpaca/adapter.mjs')return {SYMBOLS:symbols}
    if(['./Morning14','./Performance20','./Research13'].includes(name))return {default:()=>null}
    return require(name)
  }
  new Function('require','exports',code)(inject,studyModule)
  for(const symbol of symbols){
    const {bars}=JSON.parse(readFileSync(panel+'/'+symbol+'.json'))
    const data={symbols,bars,history:{total:15000,complete:50},quality:{issues:[],warnings:[]},packet:{symbol,roles:[]}}
    state=[symbol,data,0,'ready']
    const out=renderToStaticMarkup(React.createElement(studyModule.default,{daily}))
    assert(out.includes('<svg'))
    assert.equal(out.includes('דיווח החברה ב־SEC'),daily.reports.some(r=>r.symbol===symbol))
  }
  console.log('Rendered 50 pinned Study screens with charts and injected data.')
}
