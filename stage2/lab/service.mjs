import {runHost} from '../host/runner.mjs'
import {renderLab} from '../ui/lab.mjs'

const topics={
 NVDA:'האם הצמיחה בהכנסות מתיישבת עם שינוי המחיר ומה מגבלות ההשוואה?',
 MSFT:'מה היחס בין הסגירה לממוצע הקצר ומה מוסיפה צמיחת ההכנסות?',
 SOFI:'כיצד השתנו ההכנסות נטו לפי GAAP ומה אפשר להסיק מהן על רווחיות?',
 TSLA:'מה מלמדות התשואה והתנודתיות היומית והאם הן מוכיחות השפעת חדשות?',
 XOM:'כיצד השתנו ההכנסות התפעוליות ומחיר המניה והאם הנתונים מבודדים השפעת נפט?'
}
const ensure=(ok,msg)=>{if(!ok)throw Error(msg)}
export function lab(legacy,bridge,inputs,run){
  const symbols=Object.keys(topics)
  const bySymbol=new Map(inputs.map(x=>[x.symbol,x]))
  ensure(inputs.length===5&&symbols.every(s=>bySymbol.has(s))&&new Set(inputs.map(x=>x.day)).size===1,'incomplete batch')
  const key=s=>'stage2/'+run+'/'+s+'.json'
  async function read(bucket,s){
    const obj=await bucket.get(key(s))
    return obj?{state:await obj.json(),etag:obj.etag}:{}
  }
  async function one(bucket,s,decisions=[]){
    ensure(symbols.includes(s)&&Array.isArray(decisions)&&decisions.length<=11,'bad request')
    const {state,etag}=await read(bucket,s)
    if(decisions.length)ensure(!state?.report&&decisions[0]?.revision===(state?.revision??0),'stale revision')
    let index=0
    const result=await runHost(bySymbol.get(s),topics[s],{bridge,state,choose:()=>decisions[index++]??null})
    if(decisions.length){
      ensure(result.state.revision===(state?.revision??0)+decisions.length,'extra steps')
      const saved=await bucket.put(key(s),JSON.stringify(result.state),{onlyIf:etag?{etagMatches:etag}:{etagDoesNotMatch:'*'}})
      ensure(saved,'concurrent update, read again')
    }
    return result.report||result.context
  }
  const headers={'cache-control':'private, no-store','x-content-type-options':'nosniff'}
  return {async fetch(req,env,ctx){
    const path=new URL(req.url).pathname
    if(path==='/stage2'&&req.method==='GET'){
      const rows=await Promise.all(symbols.map(s=>one(env.BUCKET,s)))
      return new Response(renderLab(rows.filter(x=>x.summary)),{headers:{...headers,'content-type':'text/html;charset=utf-8'}})
    }
    if(path==='/mcp'&&req.method==='POST'){
      const {id,method,params}=await req.clone().json()
      if(method==='tools/list'){
        const response=await legacy.fetch(req,env,ctx)
        const data=await response.json()
        const t=data.result.tools.find(x=>x.name==='nvda245_research')
        t.description+=' Stage 2 isolated research: choice_json {stage2:true,op:"status"|"read"|"advance",symbol?,decisions?}. action read for status/read. action step for advance accepts decisions with revision,name,reason plus summary on finish or agent,task,report on delegate. Cite all evidence IDs [e1] etc.'
        return Response.json(data,{headers})
      }
      if(method==='tools/call'&&params?.name==='nvda245_research'){
        const args=params.arguments
        let p
        try{p=JSON.parse(args?.choice_json)}catch{}
        if(p?.stage2===true){
          const reply=(value,isError=false)=>Response.json({jsonrpc:'2.0',id,result:{isError,content:[{type:'text',text:JSON.stringify(value)}]}},{headers})
          try{
            if(args.action==='read'&&p.op==='status'){
              const jobs=await Promise.all(symbols.map(async symbol=>{
                const {state}=await read(env.BUCKET,symbol)
                return {symbol,day:bySymbol.get(symbol).day,question:topics[symbol],revision:state?.revision??0,done:!!state?.report}
              }))
              return reply({jobs,done:jobs.filter(x=>x.done).length})
            }
            if(args.action==='read'&&p.op==='read')return reply(await one(env.BUCKET,p.symbol))
            ensure(args.action==='step'&&p.op==='advance'&&p.decisions?.length,'bad operation')
            return reply(await one(env.BUCKET,p.symbol,p.decisions))
          }catch(e){return reply({error:String(e.message).slice(0,180)},true)}
        }
      }
    }
    return legacy.fetch(req,env,ctx)
  }}
}
