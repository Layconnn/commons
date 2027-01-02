import { describe, expect, it } from "vitest";

import { heldWorkspaces, isHeld, notHeldSql, notHeldWhere, runWithViewer, twoStepNeededMessage } from "./context";
import { Prisma } from "../../app/generated/prisma/client";

// Who a request holds back (H7 TDD, Required two-step; FR-82 to FR-84).
const held = new Map([["w1", "Acme"]]);

describe("the two-step hold", () => {
  it("counts for the person asking only, and only in the workspace that requires it", async () => {
    await runWithViewer({ userId: "u1", held }, async () => {
      await Promise.resolve();
      expect(isHeld("w1", "u1")).toBe(true);
      expect(isHeld("w2", "u1")).toBe(false);
      // Somebody else's membership is a fact about them, not about the viewer.
      expect(isHeld("w1", "u2")).toBe(false);
    });
  });

  it("is off outside a request, and apart between requests at the same time", async () => {
    expect(heldWorkspaces("u1").size).toBe(0);
    const seen = await Promise.all([
      runWithViewer({ userId: "u1", held }, async () => { await new Promise((done) => setTimeout(done, 5)); return isHeld("w1", "u1"); }),
      runWithViewer({ userId: "u1", held: new Map() }, async () => { await Promise.resolve(); return isHeld("w1", "u1"); }),
    ]);
    expect(seen).toEqual([true, false]);
  });

  it("writes the same condition for Prisma and for SQL", () => {
    runWithViewer({ userId: "u1", held }, () => {
      expect(notHeldWhere("u1")).toEqual({ NOT: { workspaceId: { in: ["w1"] } } });
      expect(notHeldWhere("u2")).toEqual({});
      const sql = notHeldSql("u1", Prisma.sql`m."workspaceId"`);
      expect(sql.values).toEqual(["w1"]);
      expect(sql.sql).toContain("NOT IN");
      expect(notHeldSql("u2", Prisma.sql`m."workspaceId"`).sql).toBe("TRUE");
    });
  });

  it("names the workspace in the refusal", () => {
    expect(twoStepNeededMessage("Acme")).toBe("Acme requires two-step sign-in. Turn it on to open this workspace.");
  });
});
