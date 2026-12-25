import test from "node:test";
import assert from "node:assert/strict";
import {projectResearchTimeline} from "./timeline.mjs";
const e=(seq,event,run="t1.main",parent,session="s1")=>({v:1,session,turn:"t1",run,seq,ts:"2026-12-24T20:00:00Z",event,...(parent?{parent}:{})});
test("track explicit agent parent, tool evidence and unsupported event without retaining secrets",()=>{
 const records=[
 e(1,{type:"turn.started",question:"secret"}),
 e(3,{type:"tool.called",call:"c1",name:"news",args:{token:"SECRET"}}),
 e(2,{type:"agent.started",agent:"main",model:"m"}),
 e(4,{type:"agent.started",agent:"macro",tier:"quick"},"t1.macro","t1.main"),
 e(5,{type:"tool.completed",call:"c1",evidence:"e1",articleSources:[{},{}]}),
 e(6,{type:"model.reasoning.delta",text:"secret reasoning"}),
 e(7,{type:"agent.completed",report:"secret report"},"t1.macro"),
 e(8,{type:"turn.completed",answer:"secret answer",missingCitations:["e99"]})];
 const {turns}=projectResearchTimeline(records); const t=turns[0];
 assert.equal(t.status,"completed"); assert.equal(t.runs[1].parent,"t1.main"); assert.equal(t.tools[0].articleCount,2);
 assert.deepEqual(t.missingCitations,["e99"]); assert.doesNotMatch(JSON.stringify(t),/SECRET|secret/);
});
test("failure and unfinished tool never masquerade as success",()=>{
 const t=projectResearchTimeline([e(1,{type:"tool.called",call:"x",name:"a"}),e(2,{type:"tool.failed",call:"y",error:{kind:"data_unavailable"}}),e(3,{type:"turn.failed"})]).turns[0];
 assert.equal(t.status,"failed"); assert.equal(t.tools[0].status,"running"); assert.equal(t.tools[1].unmatched,true);
});
test("detect replay duplicate and distinguish sessions",()=>{
 assert.throws(()=>projectResearchTimeline([e(1,{type:"turn.started"}),e(1,{type:"turn.started"})]),/Duplicate/);
 assert.equal(projectResearchTimeline([e(1,{type:"turn.started"}),e(1,{type:"turn.started"},"t1.main",undefined,"s2")]).turns.length,2);
});
