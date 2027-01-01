import { captureError } from "../observability/sentry";

// The first attempt, right after the response (H7 FRD, FR-45): Next's
// after() runs once the request, and so its transaction, has finished. A
// change that rolled back left no delivery to find. Outside a request
// (scripts, node tests), or if this instance dies first, the sweep makes the
// attempt (NFR-13). Tests swap the scheduler.

type KickScheduler = (run: () => Promise<void>) => void;

let scheduler: KickScheduler | null = null;

export function setKickSchedulerForTests(next: KickScheduler | null): void {
  scheduler = next;
}

export function kickDeliveries(deliveryIds: readonly string[]): void {
  if (!deliveryIds.length) return;
  const run = async () => {
    // Loaded on use: deliver.ts reaches the notification and activity services, which load the outbox.
    const { attemptDelivery } = await import("./deliver");
    await Promise.all(deliveryIds.map((deliveryId) =>
      attemptDelivery(deliveryId).catch((error) => captureError(error, { area: "webhooks", deliveryId }))));
  };
  if (scheduler) {
    scheduler(run);
    return;
  }
  void import("next/server")
    .then(({ after }) => after(run))
    .catch(() => undefined);
}
