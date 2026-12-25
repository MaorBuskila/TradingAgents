// GOV-006 terminal projection for this local-only Worker. Never call providers here.
const sourceURI = "https://github.com/MaorBuskila/TradingAgents/tree/lab/stage1-nvda/stage1";

function check(ok, message) {
  if (!ok) throw new Error("GOV-006: " + message);
}
function utc(x) {
  check(typeof x === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(x)
    && Number.isFinite(Date.parse(x)) && new Date(x).toISOString().slice(0,19) === x.slice(0,19), "invalid UTC time");
  return x;
}
function text(x) {
  check(typeof x === "string" && x.trim().length > 0, "missing text");
  return x;
}
function id(value) {
  check(/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/.test(text(value)), "invalid identifier");
  return value;
}
function argumentsFor(choice) {
  const out = {};
  const a = choice.args || {};
  if (typeof a.expression === "string" && /^[a-zA-Z0-9_ +*/().,^-]{1,250}$/.test(a.expression))
    out.expression = a.expression;
  if (a.values && typeof a.values === "object")
    for (const [k,v] of Object.entries(a.values))
      if (/^[a-zA-Z]\w{0,31}$/.test(k) && Number.isFinite(v)) out["value."+k] = v;
  if (Array.isArray(a.series)) out.series_count = a.series.length;
  return out;
}

export function project(state) {
  const {run, revision, status, history, input, elapsed_ms} = state;
  check(status === "completed" && Array.isArray(history) && history.length >= 2, "completed history required");
  id(run);
  check([revision, elapsed_ms].every(v => Number.isSafeInteger(v) && v >= 0), "invalid counters");
  const {symbol,currency,basis,bars} = input;
  check(/^[A-Z0-9][A-Z0-9._-]{0,23}$/.test(text(symbol)) && /^[A-Z]{3}$/.test(text(currency))
    && ["raw","adjusted","unavailable"].includes(basis), "invalid price metadata");
  const day = bars.at(-1).day;
  utc(text(day)+"T00:00:00Z");
  const last = history.at(-1);
  const summary = text(last.choice.text);
  const as_of = utc(last.created);
  const observed = utc(input.price_as_of ?? history[0].created);
  check(Date.parse(observed) <= Date.parse(as_of) && day <= observed.slice(0,10), "future price");
  const evidence = [], routing = [], ids = new Set();
  let previous = -Infinity;
  for (const step of history.slice(0,-1)) {
    const {choice, answer, reason} = step;
    const time = utc(step.created);
    check(Date.parse(time) >= previous && Date.parse(time) <= Date.parse(as_of)
      && day <= time.slice(0,10), "invalid evidence order");
    previous = Date.parse(time);
    const name = text(choice.name);
    const key = /^\s*\[(e\d+)\]/.exec(text(answer))?.[1];
    check(key && !ids.has(key), "missing or duplicate evidence ID");
    ids.add(id(key));
    const delegated=name==='delegate'
    if(delegated)check(step.delegation?.status==='completed'&&step.delegation.agent===choice.args.agent,'invalid handoff')
    evidence.push({
      id:key, kind:delegated?"specialist":"computed", source:delegated?choice.args.agent+" / "+choice.sources.join(", "):step.actor+" / "+name,
      uri:input.sources[choice.sources?.[0]??"prices"]?.url??sourceURI, period_end:day, published_at:time, retrieved_at:time,
      freshness:"unknown", summary:answer,
    });
    routing.push({
      id:"r"+(routing.length+1), kind:delegated?"delegate":"tool", name:delegated?choice.args.agent:name,
      reason:text(reason ?? "Tool selected by research host. Purpose not recorded."),
      evidence_ids:[key], arguments:argumentsFor(choice),
    });
  }
  const cited = [...new Set(Array.from(summary.matchAll(/\b(e\d+)\b/g), m => m[1]))];
  check(cited.length && cited.every(k => ids.has(k)), "missing or unknown citation");
  routing.push({id:"r"+(routing.length+1), kind:"direct", name:"response",
    reason:text(last.reason ?? "Research host returned its final response."),
    evidence_ids:cited, arguments:{}});
  const limitations = [
    ...(input.limitations || []).map(text),
    ...input.dataQuality.priceFinal?[]:["Historical snapshot only. Price finality and freshness are unverified."],
    "Evidence times refer to local computation. Original source dates appear in the run.",
  ];
  if (!input.price_as_of) limitations.push("Price timestamp is the first local lookup, not the exchange close.");
  return {
    schema_version:"v24.1", run_id:run, decision_id:id(run+".decision"),
    input_id:id(state.input_id ?? run+"."+id(input.priceId)), symbol, as_of, status,
    trading_approved:false, price:{basis, currency, final:input.dataQuality.priceFinal===true, as_of:observed},
    evidence, routing, decision:{summary,evidence_ids:cited,limitations},
    usage:{data_credits:0,ai_credits:0,requests:input.dataQuality.requests,elapsed_ms},
    resume:{revision,checkpoint_id:id(run+".checkpoint."+revision),
      idempotency_key:id(run+".step."+revision)},
  };
}
