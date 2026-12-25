/**
 * Optional calibration of decision reflections, inspired by #1087.
 * All returns are decimals (0.02 == 2%). Never infer expected return from a
 * realized outcome or assume missing data are zero.
 */
import { isIsoDate, ratingDirection } from "./permutation.mjs";

/** @param {unknown} value */
function finiteReturn(value) { return typeof value === "number" && Number.isFinite(value); }
function validHorizon(value) { return Number.isInteger(value) && value > 0; }
function identifier(value) { return typeof value === "string" && value.trim().length > 0; }

/**
 * Validate a structured pre-entry forecast. A target price is not automatically
 * an expected return; only an explicit forecast can be recorded. Caller must
 * persist it immutably at decision time, independently from outcomes.
 */
export function recordForecast(forecast) {
  if (forecast === null || forecast === undefined || forecast.expectedReturn === undefined || forecast.expectedReturn === null)
    return null;
  if (!finiteReturn(forecast.expectedReturn) || forecast.returnBasis !== "raw-return" ||
      !isIsoDate(forecast.decisionDate) || !validHorizon(forecast.horizonDays) || !identifier(forecast.ticker) ||
      !identifier(forecast.forecastId))
    throw new TypeError("Forecast requires explicit finite raw-return estimate, date, ticker, ID and horizon");
  return Object.freeze({
    expectedReturn:forecast.expectedReturn, returnBasis:"raw-return", decisionDate:forecast.decisionDate,
    horizonDays:forecast.horizonDays,ticker:forecast.ticker.trim().toUpperCase(),forecastId:forecast.forecastId
  });
}
/**
 * Compare a pre-recorded forecast to a settled raw return of the SAME ticker,
 * date and trading-day horizon. Alpha is optional and only used separately
 * to evaluate the stated directional rating. No trading or weight changes.
 */
export function calibrateReflection({forecast, outcome, rating, denominatorFloor=0.01}) {
  if (typeof denominatorFloor !== "number" || !Number.isFinite(denominatorFloor) || denominatorFloor < 0.01)
    throw new RangeError("Surprise denominator floor must be at least one percentage point");
  const expected = recordForecast(forecast);
  if (!expected) return {status:"missing-forecast", surpriseRatio:null};
  if (!outcome || outcome.rawReturn === null || outcome.rawReturn === undefined)
    return {status:"pending-outcome", surpriseRatio:null};
  if (!finiteReturn(outcome.rawReturn) || outcome.returnBasis !== "raw-return" ||
      !isIsoDate(outcome.decisionDate) || !isIsoDate(outcome.settlementDate) ||
      outcome.settlementDate <= expected.decisionDate || !validHorizon(outcome.horizonDays) ||
      !identifier(outcome.ticker))
    throw new TypeError("Outcome requires finite settled raw return with valid dates, ticker and horizon");
  if (outcome.decisionDate !== expected.decisionDate || outcome.horizonDays !== expected.horizonDays ||
      outcome.ticker.trim().toUpperCase() !== expected.ticker)
    throw new Error("Forecast and outcome refer to different evaluated cells");
  const denominator = Math.max(Math.abs(expected.expectedReturn), denominatorFloor);
  const error = outcome.rawReturn - expected.expectedReturn;
  const surpriseRatio = Math.abs(error) / denominator;
  if (!Number.isFinite(surpriseRatio)) throw new RangeError("Unexpected return magnitude");
  const dir = ratingDirection(rating);
  const hasAlpha = finiteReturn(outcome.alphaReturn) && identifier(outcome.benchmark);
  return {
    status:"calibrated", forecastId:expected.forecastId,
    expectedReturn:expected.expectedReturn, rawReturn:outcome.rawReturn, signedError:error,
    denominator, denominatorFloor, surpriseRatio,
    rawSignMatched:expected.expectedReturn === 0 || outcome.rawReturn === 0 ? null : Math.sign(expected.expectedReturn) === Math.sign(outcome.rawReturn),
    directionalAlphaScore:hasAlpha && dir !== undefined && dir !== 0 ? dir * outcome.alphaReturn : null,
    benchmark:hasAlpha ? outcome.benchmark : null,
    interpretation:"Compare the ex-ante forecast and thesis to the actual outcome; large misses may reflect unexpected market conditions or flawed assumptions, not proof of luck or skill. No automatic confidence change."
  };
}
