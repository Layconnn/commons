import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { PageMeta } from "@repo/validators/page";
import { ERROR_COPY } from "@/lib/pages/labels";
import { pageAwareness, resetPageAwarenessForTests } from "@/lib/pages/sync/awareness";
import { LIMITED_AFTER_MS } from "@/lib/pages/sync/live-transport";

const mocks = vi.hoisted(() => ({ status: "live" as string }));
vi.mock("@/components/live/LiveProvider", () => ({ useLiveStatus: () => mocks.status }));

import { CollabNotices } from "./CollabNotices";

// Limited live editing and read-only now (knowledge FRD, FR-57, FR-58).

const P = "cp00000000000000000000001";
const viewer = { canRead: true, canComment: true, canEdit: true, canManage: true, canTrash: true, canVerify: true };
function page(extra: Partial<PageMeta> = {}): PageMeta {
  return {
    id: P, workspaceId: "cw00000000000000000000001", kind: "DOC", title: "Runbook", icon: null, access: "WORKSPACE", parentId: null, databaseId: null, isTemplate: false, fromTemplate: null,
    createdBy: { id: "cu", label: "Ada" }, owner: { id: "cu", label: "Ada" }, editors: [], createdAt: new Date(), lastEditedAt: null, lastEditedLabel: null,
    archivedAt: null, wordCount: 0, breadcrumbs: [], viewer, verification: null, counts: { children: 0, comments: 0, backlinks: 0, decisions: 0 }, ...extra,
  };
}

beforeEach(() => { resetPageAwarenessForTests(); mocks.status = "live"; });
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("CollabNotices", () => {
  it("says nothing while live editing works", () => {
    render(<CollabNotices page={page()} />);
    expect(screen.getByRole("status").textContent).toBe("");
  });

  it("says live editing is limited at once without a live driver", () => {
    mocks.status = "off";
    render(<CollabNotices page={page()} />);
    expect(screen.getByRole("status").textContent).toBe(ERROR_COPY.limitedLive);
  });

  it("waits a few seconds before saying so during an outage, and when the page channel is down", async () => {
    vi.useFakeTimers();
    mocks.status = "reconnecting";
    const { rerender } = render(<CollabNotices page={page()} />);
    expect(screen.getByRole("status").textContent).toBe("");
    await act(async () => { await vi.advanceTimersByTimeAsync(LIMITED_AFTER_MS); });
    expect(screen.getByRole("status").textContent).toBe(ERROR_COPY.limitedLive);
    mocks.status = "live";
    rerender(<CollabNotices page={page()} />);
    expect(screen.getByRole("status").textContent).toBe("");
    act(() => pageAwareness(P).setLimited(true));
    expect(screen.getByRole("status").textContent).toBe(ERROR_COPY.limitedLive);
  });

  it("says the page is read-only now when edit access goes, until dismissed", () => {
    const { rerender } = render(<CollabNotices page={page()} />);
    rerender(<CollabNotices page={page({ viewer: { ...viewer, canEdit: false } })} />);
    expect(screen.getByRole("status").textContent).toBe(ERROR_COPY.readOnlyNow);
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.getByRole("status").textContent).toBe("");
  });

  it("doesn't call a page that was always read-only 'read-only now', and skips databases", () => {
    const { rerender } = render(<CollabNotices page={page({ viewer: { ...viewer, canEdit: false } })} />);
    expect(screen.getByRole("status").textContent).toBe("");
    mocks.status = "off";
    rerender(<CollabNotices page={page({ kind: "DATABASE" })} />);
    expect(screen.queryByRole("status")).toBeNull();
  });
});
