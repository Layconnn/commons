import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const asked = vi.hoisted(() => vi.fn());
vi.mock("@/lib/trpc/api-client", () => ({
  trpc: { twoStepRule: { people: { useQuery: (_input: unknown, options: { enabled: boolean }) => { asked(options.enabled); return { data: options.enabled ? { required: true, without: ["u1"] } : undefined }; } } } },
}));

import { NoTwoStep } from "./NoTwoStep";

afterEach(cleanup);

describe("NoTwoStep (H7 FR-87)", () => {
  it("marks only who lacks it, for the owner and admins", () => {
    render(<><NoTwoStep workspaceId="w1" userId="u1" viewerRole="ADMIN" /><NoTwoStep workspaceId="w1" userId="u2" viewerRole="ADMIN" /></>);
    expect(screen.getAllByText("No two-step")).toHaveLength(1);
  });

  it("neither asks nor shows anything for a member", () => {
    asked.mockClear();
    render(<NoTwoStep workspaceId="w1" userId="u1" viewerRole="MEMBER" />);
    expect(asked).toHaveBeenCalledWith(false);
    expect(screen.queryByText("No two-step")).toBeNull();
  });
});
