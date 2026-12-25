// Point-in-time valuation, inspired by TauricResearch/TradingAgents PR #1406.
// No network, secrets, provider or trading actions. Caller supplies reviewed facts.
/** @typedef {{coverDate:string,filedDate:string,shares:number,source:string}} ShareFact */
/** @typedef {{date:string,close:number,source:string,basis:"as-traded"|"split-adjusted",adjustedThrough?:string,currency:string}} PriceFact */
/** @typedef {{date:string,ratio:number,source:string}} Split */
/** @typedef {{from:string,through:string,source:string}} SplitCoverage */
/** @typedef {{asOf:string,prices:PriceFact[],shareFacts:ShareFact[],splits:Split[],splitCoverage?:SplitCoverage, maxAgeDays?:number}} Input */
const DAY = 86_400_000;
const validDate = (value) => {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(value + "T00:00:00.000Z");
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
};
const positive = (x) => typeof x === "number" && Number.isFinite(x) && x > 0;
const nonempty = (s) => typeof s === "string" && s.trim().length > 0;
const days = (a, b) => (Date.parse(b) - Date.parse(a)) / DAY;

/**
 * Reconciles as-traded price and filed shares, and rejects incomplete split coverage.
 * All dates are exchange-local calendar dates; asOf means end of day, not intraday.
 * adjustedThrough describes ONLY retroactive split normalization, not a dividend-adjusted close.
 * Splits after the historical price date undo the provider normalization, not the price's original
 * economically observable move. Caller must supply complete split coverage to adjustedThrough.
 * Never produces enterprise value; debt market value isn't among these inputs.
 * @param {Input} input
 */
export function valuationSnapshot(input) {
  const {asOf, prices, shareFacts, splits, splitCoverage, maxAgeDays = 200} = input ?? {};
  const unavailable = (reason, details = {}) => ({
    status: "unavailable", asOf: validDate(asOf) ? asOf : null, reason, marketCap: null,
    enterpriseValue: null, ...details,
  });
  if (!validDate(asOf) || !Number.isInteger(maxAgeDays) || maxAgeDays < 0 ||
      !Array.isArray(prices) || !Array.isArray(shareFacts) || !Array.isArray(splits))
    return unavailable("invalid_input");
  if (prices.some(p => !p || !validDate(p.date) || !positive(p.close) ||
    !nonempty(p.source) || !/^[A-Z]{3}$/.test(p.currency ?? "") ||
    !["as-traded", "split-adjusted"].includes(p.basis) ||
    (p.basis === "split-adjusted" &&
      (!validDate(p.adjustedThrough) || p.adjustedThrough < p.date)) ||
    (p.basis === "as-traded" && p.adjustedThrough !== undefined)))
    return unavailable("invalid_price_fact");
  if (shareFacts.some(f => !f || !validDate(f.coverDate) || !validDate(f.filedDate) ||
    f.filedDate < f.coverDate || !positive(f.shares) || !nonempty(f.source)))
    return unavailable("invalid_share_fact");
  if (splits.some(s => !s || !validDate(s.date) || !positive(s.ratio) || !nonempty(s.source)))
    return unavailable("invalid_split_fact");
  // Duplicate split days cannot safely be multiplied, even if the duplicate looks identical.
  if (new Set(splits.map(s => s.date)).size !== splits.length) return unavailable("ambiguous_split_date");
  const eligiblePrices = prices.filter(p => p.date <= asOf).sort((a, b) => b.date.localeCompare(a.date));
  const price = eligiblePrices[0];
  if (!price) return unavailable("price_not_available_as_of");
  if (eligiblePrices.filter(p => p.date === price.date).length > 1)
    return unavailable("ambiguous_price_date", { priceDate: price.date });
  if (days(price.date, asOf) > maxAgeDays)
    return unavailable("stale_price", { priceDate: price.date });
  const eligibleShares = shareFacts.filter(f => f.filedDate <= asOf && f.coverDate <= price.date)
    .sort((a, b) => b.coverDate.localeCompare(a.coverDate) || b.filedDate.localeCompare(a.filedDate));
  const count = eligibleShares[0];
  if (!count) return unavailable("shares_not_available_as_of", { priceDate: price.date });
  if (eligibleShares.some(f => f.coverDate === count.coverDate &&
    f.filedDate === count.filedDate && f.shares !== count.shares))
    return unavailable("ambiguous_share_fact", { coverDate: count.coverDate, filedDate: count.filedDate });
  if (days(count.coverDate, asOf) > maxAgeDays)
    return unavailable("stale_shares", { coverDate: count.coverDate, filedDate: count.filedDate });
  const coverageEnd = price.basis === "split-adjusted" ? price.adjustedThrough : price.date;
  const needsCoverage = coverageEnd > count.coverDate;
  if (needsCoverage &&
      (!splitCoverage || !validDate(splitCoverage.from) || !validDate(splitCoverage.through) ||
       !nonempty(splitCoverage.source) || splitCoverage.from > count.coverDate ||
       splitCoverage.through < coverageEnd))
    return unavailable("incomplete_split_coverage", {
      requiredCoverage: { from: count.coverDate, through: coverageEnd },
    });
  // (cover, close] scales shares; a split on the cover date is already included.
  const sharesSplits = splits.filter(s => count.coverDate < s.date && s.date <= price.date)
    .sort((a, b) => a.date.localeCompare(b.date));
  // (close, adjustment basis] returns the original as-traded price.
  const priceSplits = price.basis === "split-adjusted" ?
    splits.filter(s => price.date < s.date && s.date <= price.adjustedThrough)
      .sort((a, b) => a.date.localeCompare(b.date)) : [];
  const product = (events) => events.reduce((acc, event) => acc * event.ratio, 1);
  const sharesFactor = product(sharesSplits), priceFactor = product(priceSplits);
  const shares = count.shares * sharesFactor, asTradedClose = price.close * priceFactor;
  const marketCap = shares * asTradedClose;
  if (![sharesFactor, priceFactor, shares, asTradedClose, marketCap].every(positive))
    return unavailable("nonfinite_valuation");
  return {
    status: "ok", asOf, marketCap, enterpriseValue: null, currency: price.currency,
    shares, asTradedClose,
    provenance: {
      shares: { ...count }, price: { ...price },
      shareSplitFactor: sharesFactor, priceSplitFactor: priceFactor,
      shareSplits: sharesSplits.map(s => ({ ...s })), priceSplits: priceSplits.map(s => ({ ...s })),
      splitCoverage: needsCoverage ? { ...splitCoverage } : null,
      maxAgeDays, availability: "date-level; no intra-day filing time",
    },
  };
}
