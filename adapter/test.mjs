import test from "node:test";
import assert from "node:assert/strict";
import { hostClient } from "./host-client.mts";
import { Engine } from "../upstream/dist/engine/engine.js";
import { ToolRegistry } from "../upstream/dist/tools/registry.js";
import { calcTool } from "../upstream/dist/tools/calc.js";

const request = {system:"Test", messages:[], tools:[]};
const usage = {inputTokens: 1, outputTokens: 1};
const call = {type:"tool-call", name:"calc", callId:"c1", args:{expression:"41*17",values:{}}};
const response = {parts:[call], reason:"tool-calls", usage};
const collect = (step,signal) => Array.fromAsync(hostClient("fixture",step).stream(request,signal));

test("Engine asks the host twice and runs upstream calc between steps", async () => {
  let count = 0;
  const client = hostClient("fixture", async ({messages,tools}) => {
    count++;
    assert.ok(tools.some(t => t.name === "calc"));
    if (count === 1) return response;
    const result = messages.at(-1);
    assert.equal(result.role,"tool");
    assert.equal(result.results[0].callId,"c1");
    assert.match(result.results[0].output,/697/);
    return {parts:[{type:"text",text:"Tool verified."}],reason:"stop",usage};
  });
  const engine = new Engine({client, registry:new ToolRegistry(), core:[calcTool()],
    main:{name:"main",system:"Test",tools:[],caps:{steps:3}}, version:"1.0.4"});
  const out = await engine.ask("Calculate 41 times 17.").outcome;
  assert.equal(out.status,"completed");
  assert.equal(out.answer,"Tool verified.");
  assert.equal(count,2);
});

test("pre-cancelled request skips host", async () => {
  let called = false;
  const result = await collect(() => {called=true},AbortSignal.abort());
  assert.equal(called,false);
  assert.deepEqual(result.map(x=>x.error.kind),["aborted"]);
});

test("pending host step cancels even when callback does not settle", {timeout:1000}, async () => {
  const ac = new AbortController();
  const result = collect((_,signal) => {
    assert.equal(signal,ac.signal);
    queueMicrotask(()=>ac.abort());
    return new Promise(()=>{});
  },ac.signal);
  assert.deepEqual((await result).map(x=>x.error.kind),["aborted"]);
});

test("host failure has one terminal error without leaking details", async () => {
  const result = await collect(async()=>{throw Error("private detail")});
  assert.deepEqual(result.map(x=>x.error.kind),["provider"]);
  assert.doesNotMatch(JSON.stringify(result),/private detail/);
});

test("unlisted tool fails before any call is emitted", async () => {
  assert.deepEqual((await collect(async()=>response)).map(x=>x.error.kind),["provider"]);
});
