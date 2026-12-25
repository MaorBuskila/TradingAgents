import test from 'node:test'
import assert from 'node:assert/strict'
import {rank,enrich} from '../../lib/v18/ranking.mjs'
const now=Date.parse('2026-12-25T02:00Z')
const row={symbol:'NVDA',pct:0,close:100,ma50:100,volRatio:1,material:false}
const b={day:'2026-12-24',rows:[row],selected:null}
const story={score:90,title:'example',publishedAt:'2026-12-24T18:01Z'}
const events=x=>({bySymbol:{NVDA:[x]}})
const att=momentumPct=>({bySymbol:{NVDA:{score:72,momentumPct}}})
test('event can select a quiet stock, respects early close, future and indirect news',()=>{
 const v=rank(b,events(story),{}, {},now)
 assert.equal(v.selected,'NVDA')
 assert.equal(v.top[0].stories[0].afterClose,true)
 assert.equal(rank(b,events({...story,related:true}),{},{},now).selected,null)
 assert.equal(rank(b,events({...story,publishedAt:'2026-12-26'}),{},{},now).selected,null)
 assert.deepEqual(v.rows,b.rows)
})
test('community acceleration and macro stress are independent, no data preserves original move selection',()=>{
 assert.equal(rank(b,{}, {},att(70),now).selected,'NVDA')
 assert.equal(rank(b,{}, {},att(null),now).selected,null)
 assert.equal(rank({...b,rows:[{...row,pct:-2}]},{},{riskScore:80},{},now).selected,'NVDA')
 assert.equal(rank({...b,rows:[{...row,pct:3,material:true}]},{},{},{},now).selected,'NVDA')
})
test('news and macro scoped to news, no elevation of social excerpts',()=>{
 const v=rank(b,events(story),{riskScore:20},att(70),now)
 const x=enrich({symbol:'NVDA',evidence:[],roles:[{id:'news',tools:[]},{id:'social',instruction:''}],waitReasons:[],research:{asOf:new Date(now).toISOString(),gaps:['news','social'],eligible:[]}},v,{items:[{text:'untrusted'}]})
 assert.deepEqual(x.evidence.map(e=>e.ref),['E14','E15'])
 assert.ok(x.evidence.every(e=>e.role==='news'))
 assert.deepEqual(x.research.gaps,['social'])
})
