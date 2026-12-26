import {test} from 'node:test';
import assert from 'node:assert/strict';
import {project} from './contract.mjs';

function sample() {
  const input = {symbol:"NVDA", priceId:"p1", currency:"USD", basis:"raw",
    bars:[{day:"2026-12-24"}], source:"synthetic"};
  const created = "2026-12-25T12:00:00Z";
  return {input, run:"sample", revision:3, status:"completed", elapsed_ms:7, history:[
    {created, choice:{name:"calc",args:{expression:"a+b", values:{a:1,b:2}, token:"private"}},
      answer:"[e5] calc 3", reason:"Compare two observations."},
    {created, choice:{name:"calc",args:{}}, answer:"[e7] calc 5", reason:"Check difference."},
    {created, choice:{text:"Result [e7] confirmed [e7]."}, reason:"Summarize observations."},
  ]};
}
test("actual evidence IDs, cited subset, local usage and nonfinal price",()=>{
  const s=sample(), x=project(s);
  assert.deepEqual(x,project(JSON.parse(JSON.stringify(s))));
  assert.deepEqual(x.evidence.map(e=>e.id),["e5","e7"]);
  assert.deepEqual(x.decision.evidence_ids,["e7"]);
  assert.deepEqual(x.usage,{requests:2,data_credits:0,ai_credits:0,elapsed_ms:7});
  assert.equal(x.price.final,false);
  assert.equal(x.trading_approved,false);
  assert.equal(x.routing[0].arguments["value.b"],2);
  assert.ok(!("token" in x.routing[0].arguments));
  s.history[2].choice.text="Different conclusion [e5]";
  assert.equal(project(s).decision.summary,"Different conclusion [e5]");
});
test("rejects invented or missing references and duplicate evidence",()=>{
  for (const t of ["[e5] [e6]", "No citation"]) {
    const s=sample(); s.history[2].choice.text=t; assert.throws(()=>project(s));
  }
  const s=sample(); s.history[1].answer="[e5] duplicate"; assert.throws(()=>project(s),/duplicate/);
});
test("rejects incomplete history, malformed dates and future inputs",()=>{
  for (const change of [
    s=>s.status="open", s=>s.input.bars[0].day="2026-12-30",
    s=>s.history[1].created="2026-12-26T00:00:00Z", s=>s.history[0].created="bad",
    s=>s.elapsed_ms=-1,
  ]) { const s=sample(); change(s); assert.throws(()=>project(s)); }
});
