// Host-side orchestration only. All tool and delegation choices come from callbacks.
export async function drive({run,call,choose,delegate,limit=18,inputId,journal,signal}){
  const require=(ok,why)=>{if(!ok)throw Error(why)}
  require(typeof run==='string'&&/^[a-z0-9-]{3,32}$/.test(run),'explicit run required')
  require(Number.isInteger(limit)&&limit>=0&&limit<=18,'invalid host limit')
  const request=(op,data={})=>JSON.stringify({stage1:true,run,op,...data})
  const read=request('read')
  function decode(r,previous){
    const raw=r?.content?.[0]?.text
    if(r?.isError)throw Error(raw||'MCP error')
    const s=JSON.parse(raw)
    require(s.run===run&&s.symbol==='NVDA','wrong run or symbol')
    require(Number.isSafeInteger(s.revision)&&Number.isSafeInteger(s.attempts)&&
      s.revision>=0&&s.revision<=s.attempts&&s.attempts<=18,'invalid counters')
    if(previous)require(s.revision>=previous.revision&&s.attempts>=previous.attempts,'counter rollback')
    if(['open','completed'].includes(s.status)){
      require(typeof s.input_id==='string'&&s.input_id&&s.input?.symbol==='NVDA','unidentified input')
      inputId??=s.input_id
      require(s.input_id===inputId,'changed input')
      require(s.budget?.provider_credits===0&&s.budget.ai_credits===0&&
        Number.isInteger(s.budget.max_attempts)&&s.budget.max_attempts<=18&&
        s.budget.max_attempts>=s.attempts,'invalid budget')
      if(s.assignment)require(s.specialists?.includes(s.assignment.agent),'unknown specialist')
    }else require(['blocked','collecting'].includes(s.status),'unknown state')
    return s
  }
  const send=async(action,choice_json)=>{
    signal?.throwIfAborted()
    return call({action,choice_json})
  }
  async function inspect(previous){
    let result
    try{result=await send('read',read)}
    catch{result=await send('read',read)}
    return decode(result,previous)
  }
  let state=await inspect(),steps=0
  const stop=reason=>({reason,steps,state})
  while(state.status==='open'){
    if(steps>=limit)return stop('host limit')
    const {revision,attempts,assignment,busy}=state
    const actor=assignment?.agent??'manager'
    const id=[run,inputId,revision].join('/')
    let payload=await journal?.get(id)
    if(payload!=null){
      const p=JSON.parse(payload)
      require(p.stage1===true&&p.run===run&&p.revision===revision&&p.actor===actor&&
        p.op==='step','invalid recovery record')
    }else{
      if(busy)return stop('reserved by another execution')
      if(attempts>=state.budget.max_attempts)return stop('server limit')
      const decide=assignment?delegate:choose
      if(!decide)return stop('awaiting '+actor)
      signal?.throwIfAborted()
      const proposed=await decide(JSON.parse(JSON.stringify(state)))
      if(proposed==null)return stop('awaiting '+actor)
      const {reason,choice}=proposed
      require(typeof reason==='string'&&reason.trim()&&choice&&typeof choice==='object'&&
        !Object.hasOwn(choice,'report'),'invalid model choice')
      payload=request('step',{revision,actor,reason,choice})
      await journal?.set(id,payload)
    }
    let result
    try{result=await send('step',payload)}
    catch{
      // A lost reply might already have committed. Do not spend a second attempt
      // when the first failed after reservation or another writer moved ahead.
      const observed=await inspect(state)
      if(observed.revision!==revision||observed.attempts!==attempts||observed.busy||observed.status!=='open'){
        state=observed
        if(state.revision!==revision+1)return stop('reconcile reservation')
        await journal?.delete(id)
        steps++
        continue
      }
      result=await send('step',payload)
    }
    if(result?.isError){
      if(result.content?.[0]?.text!=='pending')await journal?.delete(id)
      throw Error(result.content?.[0]?.text||'MCP rejected step')
    }
    state=decode(result,state)
    require(state.revision===revision+1,'unexpected revision')
    await journal?.delete(id)
    steps++
  }
  return stop(state.status)
}
