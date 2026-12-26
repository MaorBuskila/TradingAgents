const html=require('fs').readFileSync(process.argv[2],'utf8')
const assert=require('node:assert/strict')
class El{
 children=[];checked=false;value='';style={};dataset={}
 append(n){this.children.push(n)}
 setAttribute(k,v){this[k]=v}
 replaceChildren(){this.children=[];this.textContent=''}
 get childElementCount(){return this.children.length}
}
const ids=Object.fromEntries([...html.matchAll(/ id="(.*?)"/g)].map(m=>[m[1],new El()]))
ids.model.textContent=html.match(/id="model">(.*?)<\/script>/s)[1]
const {reports}=JSON.parse(ids.model.textContent)
const document={getElementById:id=>ids[id],createElement:()=>new El(),querySelectorAll:()=>[...ids.stocks.children,...ids.leaders.children]}
require('node:vm').runInNewContext(html.match(/<script>(.*?)<\/script>/s)[1],{document,location:{hash:''},window:{addEventListener(){}},URL,matchMedia:()=>({matches:false})})
assert.equal(ids.stocks.children.length,50)
assert.equal(ids.leaders.children.length,5)
for (const b of ids.stocks.children){
 b.onclick()
 const r=reports.find(r=>r.symbol===b.dataset.symbol)
 assert.equal(!!ids.report.hidden,!r)
 assert.equal(ids.summary.textContent,r?.summary||'')
 assert.equal(ids.evidence.childElementCount,r?.report.evidence.length||0)
 assert.equal(ids.trace.childElementCount,r?.report.trace.length||0)
 assert.equal(ids.sources.childElementCount,r?1:0)
}
ids.only.checked=true;ids.only.onchange();assert.equal(ids.stocks.childElementCount,5)
ids.search.value=reports[0].symbol.toLowerCase();ids.search.oninput();assert(ids.stocks.childElementCount)
console.log('passed')
