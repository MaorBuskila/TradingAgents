// Read-only projection for metrics. Never rewrite the append-only history.
import { isDeepStrictEqual } from "node:util";

export function decisionSample(entries) {
  const seen = new Map();
  let duplicates = 0;
  for (const entry of entries) {
    if (entry.kind !== "decision") continue;
    if (typeof entry.id !== "string" || !entry.id.trim()) {
      throw new TypeError("Missing decision ID");
    }
    const prior = seen.get(entry.id);
    if (!prior) seen.set(entry.id, entry);
    else if (isDeepStrictEqual(prior, entry)) duplicates++;
    else throw new Error("Conflicting decision replay: " + entry.id);
  }
  return { decisions: [...seen.values()], duplicates };
}
