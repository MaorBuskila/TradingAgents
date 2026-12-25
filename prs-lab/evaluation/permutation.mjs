/**
 * Optional decision-journal evaluator, inspired by TradingAgents PR #1700.
 * Alpha and outputs are decimal returns, e.g. 0.02 == 2%.
 * @typedef {{date:string,ticker:string,rating:unknown,alpha:unknown}} Cell
 */
const DIRECTION = new Map([["buy",1],["overweight",1],["hold",0],["underweight",-1],["sell",-1]]);
/** @param {unknown} rating @returns {number|undefined} */
export function ratingDirection(rating) {
  return typeof rating === "string" ? DIRECTION.get(rating.trim().toLowerCase()) : undefined;
}

/** @param {unknown} date @returns {boolean} */
export function isIsoDate(date) {
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const time = new Date(date + "T00:00:00Z");
  return Number.isFinite(+time) && time.toISOString().slice(0, 10) === date;
}

/** @param {number} seed */
function seededRandom(seed) {
  let state = seed >>> 0;
  // Mulberry32; integer arithmetic is deterministic in both Node and Workers.
  return () => {
    let t = state = (state + 0x6D2B79F5) >>> 0;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/** @param {number[]} values @param {()=>number} rng */
function shuffle(values, rng) {
  for (let i = values.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [values[i], values[j]] = [values[j], values[i]];
  }
  return values;
}

/**
 * Sort products before compensated summation: equal multisets are exact ties,
 * regardless of permutation assignment/order (including uniform market days).
 * @param {number[]} terms
 */
function stableMean(terms) {
  terms.sort((a,b) => a-b);
  // Scale before summing, preventing overflow for valid but extreme inputs.
  let scale = 0;
  for (const n of terms) scale = Math.max(scale, Math.abs(n));
  if (scale === 0) return 0;
  let sum = 0, correction = 0;
  for (const term of terms) {
    const x = term / scale, next = sum + x;
    correction += (Math.abs(sum) >= Math.abs(x)) ? (sum - next) + x : (x - next) + sum;
    sum = next;
  }
  return (sum + correction) / terms.length * scale;
}

/**
 * Compare actual ratings with the same ratings randomly reassigned to settled
 * outcomes. HOLD participates in assignment but not directional score.
 * Unknown ratings (including REVIEW/WAIT) and missing alpha are not scored.
 * Input must represent one frozen evaluation policy, horizon, benchmark and
 * sampling universe. Reject duplicate eligible date/ticker cells.
 * @param {Iterable<Cell>} cells
 * @param {{iterations?:number,seed?:number}} [options]
 */
export function ratingShuffleTest(cells, { iterations = 2000, seed = 0 } = {}) {
  if (!Number.isInteger(iterations) || iterations < 1 || iterations > 100000)
    throw new RangeError("iterations must be an integer from 1 to 100000");
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff)
    throw new RangeError("seed must be a uint32");
  const rows = [];
  const seen = new Set();
  const excluded = { unknownRating: 0, missingAlpha: 0 };
  for (const cell of cells) {
    if (!cell || typeof cell !== "object") throw new TypeError("Invalid journal cell");
    const dir = ratingDirection(cell.rating);
    if (dir === undefined) { excluded.unknownRating++; continue; }
    if (cell.alpha === null || cell.alpha === undefined) { excluded.missingAlpha++; continue; }
    if (typeof cell.alpha !== "number" || !Number.isFinite(cell.alpha))
      throw new TypeError("Settled alpha must be a finite decimal return");
    if (!isIsoDate(cell.date) || typeof cell.ticker !== "string" || !cell.ticker.trim())
      throw new TypeError("Eligible cell needs valid date and ticker");
    const ticker = cell.ticker.trim().toUpperCase();
    const id = JSON.stringify([cell.date,ticker]);
    if (seen.has(id)) throw new Error("Duplicate eligible date/ticker cell");
    seen.add(id);
    rows.push({ date: cell.date, ticker, dir, alpha: cell.alpha });
  }
  rows.sort((a,b) => a.date < b.date ? -1 : a.date > b.date ? 1 : a.ticker < b.ticker ? -1 : a.ticker > b.ticker ? 1 : 0);
  const directionalCells = rows.reduce((n,row) => n + Number(row.dir !== 0), 0);
  if (!directionalCells) return {
    status: "not-testable", reason: "no-settled-directional-cells",
    eligibleCells: rows.length, directionalCells, excluded, pValue: null
  };
  const byDate = new Map();
  for (const row of rows) {
    if (!byDate.has(row.date)) byDate.set(row.date, []);
    byDate.get(row.date).push(row);
  }
  const blocks = [...byDate.values()];
  const shuffleableDates = blocks.filter(x => x.length >= 2).length;
  // Keep the original PR's fallback but label it prominently. Do not treat it
  // as date-controlled evidence: across-date assignment can confound regimes.
  const withinDate = shuffleableDates >= 2;
  const groups = withinDate ? blocks : [rows];
  const observed = stableMean(rows.filter(row => row.dir !== 0).map(row => row.dir * row.alpha));
  const rng = seededRandom(seed);
  const nulls = [];
  for (let n=0; n<iterations; n++) {
    const products = [];
    for (const block of groups) {
      const ratings = shuffle(block.map(row => row.dir), rng);
      for (let i=0; i<block.length; i++) if (ratings[i] !== 0) products.push(ratings[i] * block[i].alpha);
    }
    nulls.push(stableMean(products));
  }
  nulls.sort((a,b) => a-b);
  const asGoodOrBetter = nulls.reduce((n,v) => n + Number(v >= observed), 0);
  return {
    status: "exploratory",
    scope: withinDate ? "within-date" : "across-date-fallback",
    dateControlled: withinDate,
    warning: withinDate
      ? "Conditional date-block test; temporal dependence, overlapping horizons, multiple testing and selection bias remain."
      : "Too few dates with multiple cells: across-date fallback is not date-controlled; do not use as evidence of skill.",
    eligibleCells: rows.length,
    directionalCells,
    dates: blocks.length,
    shuffleableDates,
    iterations, seed, excluded,
    observed,
    nullMedian: nulls[Math.floor(iterations/2)],
    nullP95: nulls[Math.min(iterations-1,Math.floor(0.95*iterations))],
    asGoodOrBetter,
    pValue: (1+asGoodOrBetter)/(iterations+1)
  };
}
