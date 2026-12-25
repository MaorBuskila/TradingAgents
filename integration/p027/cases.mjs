import {advance} from '../../cloud243/engine243.mjs'
import {settle} from '../../upstream/dist/engine/settlement.js'
import assert from 'node:assert/strict'
const dates=[]
for(let i=1;dates.length<121;i++){
 const d=new Date(Date.UTC(2025,0,i))
 if(d.getUTCDay()%6)dates.push(d.toISOString().slice(0,10))
}
const series=(label,fn)=>({label,dates,values:dates.map((_,i)=>fn(i))})
const a=series('A',i=>100+i*.12+Math.sin(i))
const b=series('B',i=>100+i*.06+Math.cos(i))
const g=series('G',i=>100*1.001**i)
const result={}
const choices={
 calc:{name:'calc',args:{expression:'(141.83/140.81-1)*100'}},
 risk:{name:'returns_risk',args:{series:[a,b]}},
 geometricRisk:{name:'returns_risk',args:{series:[g]}},
 beta:{name:'beta',args:{benchmark:b,assets:[a]}},
 correlation:{name:'correlation',args:{series:[a,b]}},
 geometricCorrelation:{name:'correlation',args:{series:[g,{...g,label:'H'}]}},
 levels:{name:'correlation',args:{series:[g,a],of:'levels'}},
 tiny:{name:'correlation',args:{series:[a,series('T',i=>100+(i===60?1e-9:0))]}}
}
for(const [id,choice] of Object.entries(choices)){
 const one=await advance(null,'Evaluate '+id,choice)
 assert.equal(one.rows.length,1)
 const again=await advance(JSON.parse(JSON.stringify(one)),'Reuse evidence',{text:'Wait [e1]'})
 assert.equal(again.answer,'Wait [e1]')
 assert.deepEqual(again.rows[0].payload,one.rows[0].payload)
 result[id]={payload:one.rows[0].payload,answer:one.answer,provenance:one.rows[0].provenance}
}
const bars=dates.slice(0,6).map((date,i)=>({date,close:100+i,final:true}))
for(const [id,price] of [['finite',108],['missing',null],['infinite',Infinity]]){
 result[id]=settle('2024-12-31',bars.map((bar,i)=>i===5?{...bar,close:price}:bar),bars,dates[5],{decidedAt:'2024-12-31T23:00:00Z'})
}
import {meanVariance} from "../../upstream/dist/compute/optimize.js"
import {estimatesTool} from "../../upstream/dist/tools/company.js"
const source=data=>({data,source:"fixture",notes:[],after:[]})
for (const [key,value] of [["validTarget",150],["overflowTarget",JSON.parse("1e999")]]) {
 const tool=estimatesTool({analyst:async()=>source({target_high_price:value,target_low_price:90}),calendar:async()=>source({earnings:"pending"})})
 result[key]=tool.output.parse((await tool.run(tool.input.parse({symbol:"TEST"}),{})).payload)
}
result.weights=meanVariance([[1,0,0],[0,1,0],[0,0,1]],[0,0,0],0,1/3)
console.log(JSON.stringify(result,(_,v)=>typeof v==='number'&&!Number.isFinite(v)?String(v):v))
