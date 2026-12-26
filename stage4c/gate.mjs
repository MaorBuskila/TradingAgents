// Server-side Dev projection. Authorize the viewer BEFORE loading private results.
// The client receives only the selected cohort. No positions or credentials.
import {validate} from '../stage4a/reports.mjs'
import {rank,select} from '../stage4a/daily.mjs'
import assert from 'node:assert/strict'
export function project({owner,mode,expected,load}){
  if(owner!==true||!['portfolio','five'].includes(mode))return null
  try{
    const {rows,reports,account,filings,cutoff,previous=[],last}=load()
    const ranked=rank(rows)
    assert(ranked[0].day===expected&&reports.length===5&&new Set(reports.map(r=>r.symbol)).size===5)
    assert(cutoff.slice(0,10)===expected&&Date.parse(account.effectiveAt)<=Date.parse(cutoff))
    const held=new Set(account.holdings)
    assert.deepEqual(reports.map(r=>r.symbol),select(ranked,account.holdings,[],last))
    const issuers=Object.fromEntries(Object.entries(filings).map(([k,v])=>[k,Number(v.fact.cik)]))
    const entries=reports.map((raw,i)=>{
      const s=raw.symbol
      const row=rows.find(r=>r.symbol===s)
      assert(row&&(i>=4 || held.has(s)===(i<2)))
      const item=validate(raw,s,expected,row.bars,issuers)
      const fact=filings[s].fact
      assert(item.sources[0]===fact.url&&Date.parse(fact.filed)<=Date.parse(cutoff))
      const {metrics}=ranked.find(r=>r.symbol===s)
      const old=previous.find(x=>x.symbol===s&&x.day===row.bars.at(-2).day)
      const close=metrics.close
      const prior=row.bars.at(-2).close
      const mean=row.bars.slice(-21,-1).reduce((a,b)=>a+b.close,0)/20
      const movement=close>metrics.ma20&&prior<=mean?'מעבר מעל ממוצע 20':
        close<metrics.ma20&&prior>=mean?'מעבר מתחת לממוצע 20':null
      const notices=[]
      if(previous.some(x=>x.day===row.bars.at(-2).day)&&!old)notices.push('דוח חדש בסריקה היומית')
      if(movement)notices.push(movement)
      const {limitations,evidence,trace}=item.report
      return {...item,report:{limitations,evidence:evidence.map(({id,label,value,source,unit})=>({id,label,value,source,unit})),
        trace:trace.map(({name,reason,agent,task})=>({name,reason,agent,task}))},role:i<2?'בתיק':i<4?'מחוץ לתיק':'מעקב מתחלף',close,
        change:metrics.changePct,notices: notices.map(message=>({id:expected+'-'+s+'-'+message,message}))}
    })
    return {day:expected,entries:entries.slice(0,mode==='portfolio'?2:5)}
  }catch{return null}
}
