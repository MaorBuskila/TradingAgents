// Bundled in a private Worker only. All input data comes from the host.
export function service(legacy,bridge,batch,html){
 const {ranked,inputs,run,coverage}=batch
 const headers={'cache-control':'private, no-store','x-content-type-options':'nosniff'}
 const json=x=>Response.json(x,{headers})
 const known=s=>ranked.some(r=>r.symbol===s)
 return {async fetch(req,env,ctx){
  const {pathname:path,origin}=new URL(req.url)
  const bucket=env.BUCKET
  const key=s=>'stage3/'+run+'/'+s+'.json'
  const read=async s=>{
    const obj=await bucket.get(key(s))
    return obj?{state:await obj.json(),etag:obj.etag}:{}
  }
  async function step(s,decisions=[],question){
    const input=inputs.find(i=>i.symbol===s)
    check(input&&Array.isArray(decisions)&&decisions.length<=12,'invalid job')
    const slot=question?s+'-'+await digest(question):s
    const {state,etag}=await read(slot)
    check(!decisions.length||!state?.report,'closed')
    let n=0
    const result=await runHost(input,question||input.question,{bridge,state,choose:()=>decisions[n++]??null})
    if(decisions.length){
      check(result.state.revision===(state?.revision||0)+decisions.length,'step count')
      const saved=await bucket.put(key(slot),JSON.stringify(result.state),{onlyIf:etag?{etagMatches:etag}:{etagDoesNotMatch:'*'}})
      check(saved,'stale write')
    }
    return result.report||result.context
  }
  if(path==='/stage3'&&req.method==='GET')return new Response(html,{headers:{...headers,'content-type':'text/html;charset=utf-8'}})
  if(path==='/stage3/api'&&req.method==='GET'){
    const history={}
    await Promise.all(inputs.map(async i=>{
      const s=i.symbol
      const reports=[]
      const pending=(await read('ask-'+s)).state
      if(pending)reports.push(await step(s,[],pending.question))
      reports.push(await step(s))
      history[s]=reports.map(r=>({symbol:s,day:r.day,question:r.question,summary:r.summary||'ממתין לעיבוד במעבדה',
        source:i.source+' · '+i.filing.period,links:[i.filing.url,i.newsUrl],evidence:r.evidence}))
    }))
    return json({ranked,history,coverage})
  }
  if(path==='/stage3/ask'&&req.method==='POST'){
    if(req.headers.get('origin')!==origin||req.headers.get('content-type')!=='application/json')return new Response(null,{status:403})
    const {symbol,question}=await req.json()
    if(!inputs.some(x=>x.symbol===symbol)||!text(question,500))return new Response(null,{status:400})
    const prev=await read('ask-'+symbol)
    if(prev.state&&prev.state.question!==question&&!(await step(symbol,[],prev.state.question)).summary)return new Response(null,{status:409})
    const ok=await bucket.put(key('ask-'+symbol),JSON.stringify({question}),{onlyIf:prev.etag?{etagMatches:prev.etag}:{etagDoesNotMatch:'*'}})
    return new Response(null,{status:ok?202:409})
  }
  if(path==='/mcp'&&req.method==='POST'){
    const {id,method,params}=await req.clone().json()
    if(method==='tools/list'){
      const data=await (await legacy.fetch(req,env,ctx)).json()
      data.result.tools.find(t=>t.name==='nvda245_research').description+=' Stage 3 private: choice_json {stage3:true,op:status|read|advance,symbol?,decisions?,custom?}. Same actions as stage2. For custom questions pass custom:true.'
      return json(data)
    }
    if(method==='tools/call'&&params?.name==='nvda245_research'){
      const args=params.arguments
      let p
      try{p=JSON.parse(args.choice_json)}catch{}
      if(p?.stage3===true){
        const reply=(x,isError=false)=>json({id,jsonrpc:'2.0',result:{isError,content:[{type:'text',text:JSON.stringify(x)}]}})
        try{
          if(p.op==='status'&&args.action==='read')return reply(await Promise.all(inputs.map(async({symbol})=>{
            const {state}=await read(symbol)
            const ask=(await read('ask-'+symbol)).state
            return {symbol,revision:state?.revision||0,done:!!state?.report,custom:ask?.question,customDone:ask?!!(await step(symbol,[],ask.question)).summary:false}
          })))
          check(known(p.symbol),'unknown symbol')
          const q=p.custom?(await read('ask-'+p.symbol)).state?.question:null
          check(!p.custom||q,'no request')
          if(p.op==='read'&&args.action==='read')return reply(await step(p.symbol,[],q))
          check(args.action==='step'&&p.op==='advance'&&p.decisions?.length,'bad operation')
          return reply(await step(p.symbol,p.decisions,q))
        }catch(e){return reply({error:e.message},true)}
      }
    }
  }
  return legacy.fetch(req,env,ctx)
 }}
}
