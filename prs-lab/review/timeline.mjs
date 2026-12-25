/** Read-only event projector inspired by PR #1762; never opens a server or exposes model reasoning/args. */
export function projectResearchTimeline(envelopes) {
  if (!Array.isArray(envelopes)) throw new TypeError("Expected event envelopes");
  const sessions = new Map(), notices = [];
  const ordered = [...envelopes].sort((a,b) => a.seq-b.seq);
  for (const record of ordered) {
    const { v, session, turn, run, parent, seq, ts, event } = record ?? {};
    if (v !== 1 || typeof session !== "string" || !Number.isSafeInteger(seq) || !event?.type) continue;
    let s = sessions.get(session);
    if (!s) sessions.set(session, s={seen:new Set(),turns:new Map()});
    if (s.seen.has(seq)) throw new Error("Duplicate event identity: "+session+"/"+seq);
    s.seen.add(seq);
    if (!turn) continue;
    let t = s.turns.get(turn);
    if (!t) s.turns.set(turn,t={session,turn,status:"pending",runs:new Map(),tools:new Map(),reviews:0,missingCitations:[]});
    const key = run ?? "unscoped";
    let a = t.runs.get(key);
    if (run && !a) t.runs.set(key,a={id:key,status:"pending",parent:parent??null});
    switch (event.type) {
      case "turn.started": t.status="running";t.started=ts;break;
      case "turn.completed": t.status="completed";t.finished=ts;t.durationMs=event.durationMs;t.missingCitations=Array.isArray(event.missingCitations)?event.missingCitations.filter(x=>typeof x==="string"):[];break;
      case "turn.failed": case "turn.cancelled": t.status=event.type.split(".")[1];t.finished=ts;break;
      case "agent.started": if (a) Object.assign(a,{agent:event.agent,label:event.label??event.agent,tier:event.tier,status:"running",started:ts,caller:event.call??null});break;
      case "agent.completed": case "agent.failed": case "agent.capped": if (a) Object.assign(a,{status:event.type.split(".")[1],finished:ts});break;
      case "tool.called": if (typeof event.call==="string") t.tools.set(key+"/"+event.call,{run:key,id:event.call,name:event.name,kind:event.kind??null,status:"running",started:ts});break;
      case "tool.completed": case "tool.failed": {
        const id=key+"/"+event.call; let tool=t.tools.get(id);
        if (!tool) t.tools.set(id,tool={run:key,id:event.call,unmatched:true});
        Object.assign(tool,{status:event.type.split(".")[1],finished:ts});
        if (event.type==="tool.completed") {
          tool.evidence=event.evidence??null;tool.asOf=event.asOf??null;
          tool.articleCount=Array.isArray(event.articleSources)?event.articleSources.length:0;
        } else tool.errorKind=event.error?.kind??null;
        break;
      }
      case "hitl.review": t.reviews++;break;
      case "notice": if (event.level==="warn" || event.level==="error") notices.push({session,turn,seq,run:run??null,code:event.code??null,level:event.level});break;
      default: break; // forward-compatible, in particular do not retain model.reasoning.delta.
    }
  }
  return {turns:[...sessions.values()].flatMap(s=>[...s.turns.values()].map(t=>({...t,runs:[...t.runs.values()],tools:[...t.tools.values()]}))),notices};
}
