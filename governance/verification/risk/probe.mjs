import assert from "node:assert/strict";
import {relativeOf} from "./src/compute/risk.ts";
import {correlate} from "./src/compute/correlation.ts";

const dates = Array.from({length:121}, (_,i) =>
    new Date(Date.UTC(2025,0,i+1)).toISOString().slice(0,10));
function series(label, pattern) {
    const values = [100];
    for (let i = 0; i < dates.length - 1; i++)
        values.push(values[i] * (1 + pattern[i % pattern.length]));
    return {label, dates, values, perYear:365};
}
const benchmark = series("benchmark", [.01, .01, -.01, -.01]);
function inspect(asset) {
    const relative = relativeOf(asset, benchmark);
    const matrix = correlate([asset, benchmark], "returns").matrix;
    const {correlation, r_squared, beta} = relative;
    console.log(JSON.stringify({case: asset.label, correlation, r_squared, beta, cell: matrix[0][1]}));
    if (matrix[0][1] === null) {
        // Candidate projection for the same pair, same return series, same dates only.
        return {...relative, correlation:null, r_squared:null, reason:"undefined correlation"};
    }
    return relative;
}
for (const asset of [series("flat",[0]), series("smooth",[.001])]) {
    const raw = relativeOf(asset, benchmark);
    assert.equal(raw.correlation, 0);
    assert.equal(raw.r_squared, 0);
    const projected = inspect(asset);
    assert.equal(projected.beta, 0);
    assert.equal(projected.correlation, null);
    assert.equal(projected.r_squared, null);
    assert.ok("error" in relativeOf(benchmark, asset));
}
const orthogonal = inspect(series("orthogonal",[.01,-.01,.01,-.01]));
assert.ok(orthogonal.correlation === 0 && orthogonal.r_squared === 0);
assert.equal(inspect(benchmark).correlation, 1);
assert.equal(inspect(series("inverse",[-.01,-.01,.01,.01])).correlation, -1);
