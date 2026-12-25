export type RatingDirection = 1 | 0 | -1;
export function ratingDirection(rating: unknown): RatingDirection | undefined;
export function isIsoDate(date: unknown): date is string;
export interface JournalCell {
  date: string;
  ticker: string;
  rating: unknown;
  alpha: number | null | undefined;
}
interface Excluded { unknownRating: number; missingAlpha: number; }
export type ShuffleResult = {
  status: "not-testable";
  reason: "no-settled-directional-cells";
  eligibleCells: number;
  directionalCells: number;
  excluded: Excluded;
  pValue: null;
} | {
  status: "exploratory";
  scope: "within-date" | "across-date-fallback";
  dateControlled: boolean;
  warning: string;
  eligibleCells: number;
  directionalCells: number;
  dates: number;
  shuffleableDates: number;
  iterations: number;
  seed: number;
  excluded: Excluded;
  observed: number;
  nullMedian: number;
  nullP95: number;
  asGoodOrBetter: number;
  pValue: number;
};
export function ratingShuffleTest(cells: Iterable<JournalCell>, options?: {iterations?: number; seed?: number}): ShuffleResult;
export type JsonValue = null | boolean | string | number | JsonValue[] | {[key: string]: JsonValue};
export function digestCanonical(value: JsonValue): Promise<string>;
export interface ResumeIdentity {
  strategyId: string;
  graphDigest: string;
  promptDigest: string;
  portfolioDigest: string;
  marketSnapshotDigest: string;
  decisionConfigDigest: string;
  universeDigest: string;
  models: Array<{ role: string; provider: string; model: string; reasoning?: string }>;
  dataAsOf: string;
  holdingPeriodDays: number;
  benchmark: string;
}
export interface ResumeEnvelope {
  version: 1;
  algorithm: "SHA-256";
  signature: string;
}
export function createResumeSignature(identity: ResumeIdentity): Promise<ResumeEnvelope>;
export function assertResumeSignature(recorded: ResumeEnvelope | null | undefined, proposed: ResumeEnvelope, state: {hasExistingCells: boolean}): {action:"create"; envelope:ResumeEnvelope} | {action:"resume"};
export interface Forecast {
  expectedReturn: number;
  returnBasis: "raw-return";
  decisionDate: string;
  horizonDays: number;
  ticker: string;
  forecastId: string;
}
export interface Outcome {
  rawReturn: number | null;
  returnBasis: "raw-return";
  decisionDate: string;
  settlementDate: string;
  horizonDays: number;
  ticker: string;
  alphaReturn?: number;
  benchmark?: string;
}
export function recordForecast(forecast: Forecast | Partial<Forecast> | null | undefined): Readonly<Forecast> | null;
export type CalibrationResult =
  | {status: "missing-forecast" | "pending-outcome"; surpriseRatio: null}
  | {status:"calibrated"; forecastId:string; expectedReturn:number; rawReturn:number; signedError:number; denominator:number; denominatorFloor:number; surpriseRatio:number; rawSignMatched:boolean|null; directionalAlphaScore:number|null; benchmark:string|null; interpretation:string};
export function calibrateReflection(input:{forecast:Forecast|null|undefined;outcome:Outcome|null|undefined;rating?:unknown;denominatorFloor?:number}): CalibrationResult;
