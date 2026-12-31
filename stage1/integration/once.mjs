// Read-only verifier. Supply the scheduler receipt, the originally enqueued job,
// a fresh Dev snapshot ID and independent MCP read/trace/audit/next responses.
// Never commit those private inputs. This does not establish exchange finality.
export function verifyOnce({receipt,job,state,trace,audit,next,priceId,day,filing}){
 const check=(ok,message)=>{if(!ok)throw Error(message)}
 const start=Date.parse(receipt.started_at),end=Date.parse(receipt.completed_at)
 check(receipt.recorded_status==='completed'&&start<=end,'scheduler')
 check(job.status==='queued'&&job.symbol==='NVDA'&&/^job-[a-z0-9-]{1,28}$/.test(job.run)&&
   Date.parse(job.created)<=start&&state.run===job.run&&state.question===job.question&&
   state.symbol===job.symbol&&state.status==='completed'&&state.mode==='stored500','job')
 const i=state.input,q=i.dataQuality,s=i.sources.sec
 check(/^[a-f0-9]{64}$/.test(priceId)&&state.storedPriceId===priceId&&i.priceId===priceId&&
   i.window===500&&q.storedPages===5&&q.expectedDay===day&&i.recent.at(-1)[0]===day,'snapshot')
 const observed=Date.parse(s.retrievedAt),cut=Date.parse(q.asOf)
 check(start<=observed&&observed<=cut&&cut-observed<=300000&&cut<=end&&
   q.secStatus==='host_checked'&&s.origin==='refresh'&&q.refreshed.includes('sec')&&!q.errors.sec&&
   ['period','date','accession','url'].every(k=>s[k]&&s[k]===filing[k])&&
   s.usd_millions.revenue===filing.revenue&&s.usd_millions.net_income===filing.income,'SEC refresh')
 check(audit.status==='completed'&&audit.run_id===job.run&&audit.symbol==='NVDA'&&
   audit.input_id===state.input_id&&audit.decision_id===job.run+'.decision'&&
   audit.decision.summary===state.envelope.summary&&audit.decision.limitations.length>0,'decision')
 check(audit.trading_approved===false&&audit.price.final===false&&audit.price.basis==='raw'&&
   audit.usage.ai_credits===0&&audit.usage.data_credits===0,'cost or finality')
 check(trace.length===state.revision&&trace.length===state.history.length&&trace.every((t,n)=>
   t.revision===n+1&&t.answer===state.history[n].answer&&Date.parse(t.created)>=cut&&Date.parse(t.created)<=end),'trace')
 for(const name of ['returns_risk','calc']){
   const t=trace.find(t=>t.choice.name===name&&(name==='returns_risk'?
     t.choice.args?.series?.[0]?.values?.length===500&&t.choice.args.series[0].dates?.length===500&&t.choice.args.series[0].dates.at(-1)===day&&t.answer.includes('499 daily returns'):t.choice.sources?.includes('sec')))
   const e=t&&audit.evidence.find(e=>t.answer.startsWith('['+e.id+']'))
   check(e&&audit.decision.evidence_ids.includes(e.id)&&audit.decision.summary.includes('['+e.id+']'),name)
 }
 check(next.status==='empty','queue not drained')
 return {day,period:s.period,steps:trace.length,evidence:audit.evidence.length}
}
