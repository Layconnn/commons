import { expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ cached: [] as unknown[][] }));
vi.mock("next/cache", () => ({ unstable_cache: (work: unknown, ...rest: unknown[]) => { mocks.cached.push(rest); return work; }, revalidateTag: vi.fn() }));
vi.mock("../observability/sentry", () => ({ captureError: vi.fn() }));
vi.mock("./register", () => ({ matchEntries: async () => [{ id: "row", changeId: "change", number: 60 }] }));

import { PREMISES_TAG } from "./cache";
import { premiseList } from "./list";

it("is cached under the tag that a curator's action expires, and keeps the database's ids", async () => {
  expect(mocks.cached).toEqual([[["premises-match"], { tags: [PREMISES_TAG], revalidate: 60 }]]);
  expect(await premiseList()).toEqual({ entries: [{ number: 60 }] });
});
