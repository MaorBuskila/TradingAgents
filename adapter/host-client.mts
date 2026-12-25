import type { ModelClient, ModelRequest, ModelChunk } from "../upstream/src/contracts/model.js";

type Finish = Extract<ModelChunk, { type: "finish" }>;
type Part = Extract<ModelChunk, { type: "text" | "tool-call" }>;

// One trusted, typed host callback per model step. No tool execution or retries here.
export type HostStep = (request: ModelRequest, signal: AbortSignal) => Promise<{
  parts: Part[];
  reason: Finish["reason"];
  usage: Finish["usage"];
}>;

export function hostClient(model: string, step: HostStep): ModelClient {
  return {
    model,
    async *stream(request, signal = new AbortController().signal): AsyncGenerator<ModelChunk> {
      let cancel: (() => void) | undefined;
      try {
        signal.throwIfAborted();
        const cancelled = new Promise<never>((_, reject) => {
          cancel = () => reject(signal.reason);
          signal.addEventListener("abort", cancel, { once: true });
        });
        const { parts, reason, usage } = await Promise.race([cancelled, step(request, signal)]);
        const calls = new Set<string>();
        for (const part of parts) {
          if (part.type === "text") continue;
          if (part.type !== "tool-call" || request.toolChoice === "none" ||
              !request.tools.some(tool => tool.name === part.name) ||
              !part.callId || calls.has(part.callId)) throw Error("Invalid host reply");
          calls.add(part.callId);
        }
        for (const part of parts) {
          signal.throwIfAborted();
          yield part;
        }
        signal.throwIfAborted();
        yield { type: "finish", reason, usage };
      } catch {
        const aborted = signal.aborted;
        yield { type: "error", error: {
          kind: aborted ? "aborted" : "provider", retryable: false,
          message: aborted ? "Host step cancelled" : "Host step failed",
        } };
      } finally {
        if (cancel) signal.removeEventListener("abort", cancel);
      }
    },
  };
}
