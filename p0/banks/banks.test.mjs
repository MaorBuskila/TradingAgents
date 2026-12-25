// Node 24, repository root: node --test p0/banks/banks.test.mjs
// #1664 changes the legacy Python SEC tag selector. In d25ed959 Tauric selects
// statement lines remotely (client.statement, continuity view). The TypeScript
// provider receives normalized lines, with no raw tag mapping in StatementLine.
// These synthetic cases test the local boundary only. An upstream misclassification
// still needs comparison to same-filing XBRL before bank revenue is verified.
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";

// Load the pinned mapper and its two pure dependencies, without its network client.
const source = readFileSync("upstream/src/data/tauric/provider.ts", "utf8");
function extract(begin, end) {
  const i = source.indexOf(begin);
  const j = source.indexOf(end, i);
  assert.ok(i >= 0 && j > i, "Review provider structure before rerunning");
  return source.slice(i, j + end.length);
}
const code = [
  extract("const filer =", "\n});"),
  extract("export function unitOf(", "\n}"),
  extract("function statementOf(", "\n}"),
  "export { statementOf };",
].join("\n");
const { statementOf } = await import("data:text/javascript;base64," +
  Buffer.from(stripTypeScriptTypes(code)).toString("base64"));

const filing = { accession: "mock-bank-q3", form: "10-Q", accepted_at: "2026-11-06T19:30:00Z", cik: "1818874", via: null };
const row = (line,value) => ({
  line, value, period: { start: "2026-07-01" }, unit_as_filed: "USD",
  unit: null, sources: [filing],
});
const total = row("Revenue", 1385000000);
const subset = row("Revenue from contracts with customers", 163000000);
function map(lines) {
  return statementOf({ registrants:[{cik:filing.cik, complete:true}],
    data:[{period_end:"2026-09-30",lines}], next_cursor:null }).periods[0];
}
for (const lines of [[total, subset],[subset, total]]) {
  test("bank total stays separate when first line is " + lines[0].line, () => {
    const period = map(lines);
    assert.equal(period.period_end,"2026-09-30");
    assert.deepEqual(period.lines.map(l => [l.line,l.value]),lines.map(l => [l.line,l.value]));
    const revenue = period.lines.find(l => l.line === "Revenue");
    assert.equal(revenue.value,1385000000);
    assert.equal(revenue.period_start,"2026-07-01");
    assert.equal(revenue.unit,"USD");
    assert.deepEqual(revenue.sources,[{accession:filing.accession,form:filing.form,
      cik:filing.cik,accepted_at:filing.accepted_at,predecessor:false}]);
  });
}
test("absent bank total is not inferred from a component", () => {
  assert.equal(map([subset]).lines.some(l => l.line === "Revenue"),false);
});
test("null bank total is not silently filled", () => {
  assert.equal(map([row("Revenue",null),subset]).lines[0].value,null);
});
test("ordinary standalone revenue passes through without rescaling", () => {
  assert.equal(map([row("Revenue",391035000000)]).lines[0].value,391035000000);
});
