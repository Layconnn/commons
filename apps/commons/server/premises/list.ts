import { unstable_cache } from "next/cache";

import type { PremiseList } from "@repo/validators/premise";

import { PREMISES_TAG } from "./cache";
import { matchEntries } from "./register";

// The list for the browser (Public Premises TDD, "The list"): public data, so
// one copy serves everyone. A curator's action expires it at once; the minute
// is for the end of a change's hold, which nobody announces.
export const premiseList = unstable_cache(async (): Promise<PremiseList> => ({
  entries: (await matchEntries()).map(({ id, changeId, ...entry }) => { void id; void changeId; return entry; }),
}), ["premises-match"], { tags: [PREMISES_TAG], revalidate: 60 });
