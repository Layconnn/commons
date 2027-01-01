import type { ImportPlan } from "./types";

// Sending an import's batches in order (H7 FRD, FR-53): one at a time from
// the last one the server confirmed. A busy moment or a dropped connection is
// waited out a few times; stopping between batches loses nothing.

export type SendOutcome = "sent" | "paused";

const RETRIES = 4;
// The budget for batches renews every minute (NFR-9).
const BUSY_WAIT_MS = 6_000;
const BUSY_RETRIES = 12;

const codeOf = (error: unknown) => (error as { data?: { code?: string } | null } | null)?.data?.code;

export async function sendBatches(plan: ImportPlan, from: number, options: {
  send: (batch: number, items: ImportPlan["batches"][number]) => Promise<unknown>;
  signal: AbortSignal;
  wait?: (ms: number) => Promise<void>;
  onSent?: (batch: number) => void;
}): Promise<SendOutcome> {
  const wait = options.wait ?? ((ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); }));
  for (let batch = from + 1; batch <= plan.batches.length; batch += 1) {
    let failures = 0;
    let busy = 0;
    for (;;) {
      if (options.signal.aborted) return "paused";
      try {
        await options.send(batch, plan.batches[batch - 1]!);
        break;
      } catch (error) {
        const code = codeOf(error);
        if (code === "TOO_MANY_REQUESTS" && busy < BUSY_RETRIES) {
          busy += 1;
          await wait(BUSY_WAIT_MS);
          continue;
        }
        // No answer, or the server's own failure: worth another try. Anything
        // else is an answer (stopped, refused) and won't change.
        if ((code && code !== "INTERNAL_SERVER_ERROR") || failures >= RETRIES) throw error;
        failures += 1;
        await wait(500 * 2 ** failures);
      }
    }
    options.onSent?.(batch);
  }
  return options.signal.aborted ? "paused" : "sent";
}
