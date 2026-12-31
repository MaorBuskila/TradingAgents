import {newsCoverage,pageAudit} from './coverage.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
const sample={symbol:'NVDA',roles:[{id:'news',missing:[]}],evidence:[],research:{eligible:['news'],gaps:[],headlineTone:{evidence:[{}]}}}
test('headline counts alone cannot verify news',()=>{
 assert.equal(newsCoverage(sample).status,'missing-news-evidence')
 assert.equal(newsCoverage({...sample,evidence:[{tool:'get_news',symbol:'NVDA',data:{}}]}).status,'needs-article-validation')
})
test('publication time, identity and source quality are independent of claim verification',()=>{
 const cutoff='2026-12-24T18:00:00Z'
 const article={publishedAt:cutoff,timeKind:'published',title:'headline',publisher:'publisher',url:'https://example.org/news'}
 const articles=[{}, {timeKind:'listed'},{publishedAt:'2026-12-24T18:00:01Z'},{articleId:'a0'},{url:'http://example.org'}]
 const event={type:'tool.completed',articleSourcesScope:'page-metadata-only',evidence:'e1',articleSources:articles.map((r,i)=>({...article,path:'articles['+i+']',articleId:'a'+i,...r}))}
 const audit=pageAudit(event,cutoff)
 assert.deepEqual(audit.map(r=>r.reason),[null,'time-unknown','after-cutoff','identity','metadata'])
 assert.ok(audit.every(r=>!r.claimVerified))
 assert.throws(()=>pageAudit({...event,evidence:null},cutoff))
})
