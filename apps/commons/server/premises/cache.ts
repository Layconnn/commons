import { revalidateTag } from "next/cache";

import { captureError } from "../observability/sentry";

// The cache tag of everything public that is read from the register: the
// public pages (A7) and the list that decision forms match against (A13b).
export const PREMISES_TAG = "premises";

// Call it after the transaction, so nobody caches the old answer again. The
// next reader waits for fresh data instead of getting the old answer once more.
export function expirePremises(): void {
  try {
    revalidateTag(PREMISES_TAG, { expire: 0 });
  } catch (error) {
    // Outside a Next.js request (the node tests) there is no cache to expire.
    // The change is saved either way, so this never fails the curator's action.
    if (process.env.NODE_ENV !== "test") captureError(error, { area: "premises", step: "expire" });
  }
}
