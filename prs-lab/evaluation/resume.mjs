/**
 * Optional backtest/run signature, inspired by TradingAgents PR #1612.
 * Hash only explicitly decision-relevant metadata. The persisted envelope stores
 * a SHA-256 digest, not prompts, holdings, API keys or raw model configuration.
 * Web Crypto is available in Node >=20 and Workers.
 */
import { isIsoDate } from "./permutation.mjs";

const HEX = /^[0-9a-f]{64}$/i;
const CREDENTIAL_KEY = /^(?:api[-_]?key|token|access[-_]?token|refresh[-_]?token|authorization|password|secret|client[-_]?secret|credentials?|auth[-_]?token|cookies?|private[-_]?key)$/i;
const MODEL_KEYS = new Set(["role", "provider", "model", "reasoning"]);
const INPUT_KEYS = new Set([
  "strategyId", "graphDigest", "promptDigest", "portfolioDigest", "marketSnapshotDigest",
  "decisionConfigDigest", "universeDigest", "models", "dataAsOf", "holdingPeriodDays", "benchmark"
]);

function plain(value) {
  return value !== null && typeof value === "object" &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
}

/**
 * Canonical JSON of JSON-compatible, caller-sanitized inputs.
 * Reject non-finite values, undefined, class instances, accessors, cycles, and
 * common credential keys instead of serializing them. Array order is
 * intentional and object key order is immaterial. Never log or persist inputs.
 */
function canonical(value, visiting = new Set()) {
  if (value === null || typeof value === "boolean" || typeof value === "string") return JSON.stringify(value);
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new TypeError("Digest rejects non-finite numbers");
    return JSON.stringify(value);
  }
  if (typeof value !== "object") throw new TypeError("Digest inputs must be JSON-compatible");
  if (visiting.has(value)) throw new TypeError("Digest inputs must not contain cycles");
  visiting.add(value);
  let encoded;
  if (Array.isArray(value)) {
    const descriptors = Object.getOwnPropertyDescriptors(value);
    const keys = Reflect.ownKeys(descriptors).filter(k => k !== "length");
    if (keys.length !== value.length || keys.some(k => typeof k !== "string" || !/^(0|[1-9]\d*)$/.test(k) || Number(k) >= value.length || !("value" in descriptors[k]))) {
      throw new TypeError("Sparse arrays, accessors and extra array properties are not allowed");
    }
    encoded = "[" + Array.from({length:value.length},(_,i)=>canonical(descriptors[String(i)].value, visiting)).join(",") + "]";
  } else {
    if (!plain(value)) throw new TypeError("Digest inputs must be plain JSON objects");
    const descriptors = Object.getOwnPropertyDescriptors(value);
    const keys = Reflect.ownKeys(descriptors);
    if (keys.some(key => typeof key !== "string" || CREDENTIAL_KEY.test(key) || !descriptors[key].enumerable || !("value" in descriptors[key])))
      throw new TypeError("Digest input contains an unsafe or unsupported field");
    encoded = "{" + keys.sort().map(key => JSON.stringify(key)+":"+canonical(descriptors[key].value,visiting)).join(",") + "}";
  }
  visiting.delete(value);
  return encoded;
}

/** Compute a canonical SHA-256 digest of a sanitized JSON object. */
export async function digestCanonical(value) {
  const bytes = new TextEncoder().encode(canonical(value));
  return Array.from(new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", bytes)), b => b.toString(16).padStart(2,"0")).join("");
}
function exactKeys(value, allowed, required = allowed) {
  if (!plain(value)) throw new TypeError("Expected a plain input object");
  const desc = Object.getOwnPropertyDescriptors(value);
  const keys = Reflect.ownKeys(desc);
  if (keys.some(k => typeof k !== "string" || !allowed.has(k) || !desc[k].enumerable || !("value" in desc[k])) ||
    [...required].some(k => !Object.hasOwn(desc,k)))
    throw new TypeError("Unsupported fields or missing required run identity");
}
function identifier(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._: /+@-]{0,191}$/.test(value))
    throw new TypeError("Invalid run identifier metadata");
}
function safeDigest(value) {
  if (typeof value !== "string" || !HEX.test(value)) throw new TypeError("Expected SHA-256 digest");
  return value.toLowerCase();
}

/**
 * Construct a digest-only versioned envelope. Values ending in Digest bind
 * externally computed canonical snapshots (not arbitrary labels).
 * Models are sorted by unique role, but portfolio/universe ordering semantics
 * remain the caller's responsibility when producing their digests.
 */
export async function createResumeSignature(identity) {
  exactKeys(identity, INPUT_KEYS);
  identifier(identity.strategyId);
  identifier(identity.benchmark);
  if (!isIsoDate(identity.dataAsOf) || !Number.isInteger(identity.holdingPeriodDays) || identity.holdingPeriodDays < 1)
    throw new TypeError("Invalid frozen date or holding period");
  if (!Array.isArray(identity.models) || identity.models.length === 0)
    throw new TypeError("At least one model identity is required");
  // Canonical validates array holes/accessors before any map or reads.
  canonical(identity.models);
  const roles = new Set();
  const models = identity.models.map(model => {
    exactKeys(model, MODEL_KEYS, new Set(["role","provider","model"]));
    identifier(model.role); identifier(model.provider); identifier(model.model);
    if (model.reasoning !== undefined) identifier(model.reasoning);
    if (roles.has(model.role)) throw new Error("Duplicate model role identity");
    roles.add(model.role);
    return model.reasoning === undefined
      ? { role:model.role, provider:model.provider, model:model.model }
      : { role:model.role, provider:model.provider, model:model.model, reasoning:model.reasoning };
  }).sort((a,b) => a.role < b.role ? -1 : a.role > b.role ? 1 : 0);
  const normalized = {
    strategyId: identity.strategyId, dataAsOf: identity.dataAsOf,
    holdingPeriodDays: identity.holdingPeriodDays, benchmark: identity.benchmark, models,
    graphDigest:safeDigest(identity.graphDigest), promptDigest:safeDigest(identity.promptDigest),
    portfolioDigest:safeDigest(identity.portfolioDigest), marketSnapshotDigest:safeDigest(identity.marketSnapshotDigest),
    decisionConfigDigest:safeDigest(identity.decisionConfigDigest), universeDigest:safeDigest(identity.universeDigest)
  };
  return {version:1, algorithm:"SHA-256", signature:await digestCanonical({version:1,identity:normalized})};
}
function validateEnvelope(envelope) {
  exactKeys(envelope, new Set(["version","algorithm","signature"]));
  if (envelope.version !== 1 || envelope.algorithm !== "SHA-256" || typeof envelope.signature !== "string" || !HEX.test(envelope.signature))
    throw new Error("Invalid run signature envelope");
}
/**
 * Reject legacy logs without signature and any changed decision inputs. Caller
 * must perform this check and the initial signature write under a durable
 * lock/CAS before skipping cells or resuming. hasExistingCells must reflect
 * storage state, not user input. No implicit overwrite/migration.
 */
export function assertResumeSignature(recorded, proposed, {hasExistingCells}={}) {
  if (typeof hasExistingCells !== "boolean") throw new TypeError("Explicit storage-state flag hasExistingCells required");
  validateEnvelope(proposed);
  if (recorded === null || recorded === undefined) {
    if (hasExistingCells) throw new Error("Existing run has no verified input signature; use a new run ID");
    return {action:"create", envelope:{...proposed}};
  }
  validateEnvelope(recorded);
  if (recorded.signature !== proposed.signature) throw new Error("Run inputs changed; use a new run ID");
  return {action:"resume"};
}
