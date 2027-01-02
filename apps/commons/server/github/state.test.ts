// @vitest-environment node
import { randomBytes } from "node:crypto";

import { describe, expect, it } from "vitest";

import { signInstallState, signPickTicket, STATE_TTL_MS, verifyInstallState, verifyPickTicket } from "./state";

// The install flow's signed values (work FRD, FR-48, NFR-13).
// Throwaway keys made for each run.
const secret = randomBytes(24).toString("hex");
const otherSecret = randomBytes(24).toString("hex");
const now = Date.UTC(2027, 0, 2, 10, 0, 0);
const ids = { workspaceId: "cworkspace0000000000000001", userId: "cuser000000000000000000001" };

describe("install state", () => {
  it("round-trips the workspace, the user and a nonce, and expires in 10 minutes", () => {
    const state = signInstallState(ids, secret, now);
    const read = verifyInstallState(state, secret, now + 1000);
    expect(read).toMatchObject({ w: ids.workspaceId, u: ids.userId, exp: now + STATE_TTL_MS });
    expect(read!.n.length).toBeGreaterThan(10);
    expect(verifyInstallState(state, secret, now + STATE_TTL_MS)).toBeNull();
    // Each state carries its own nonce.
    expect(verifyInstallState(signInstallState(ids, secret, now), secret, now)!.n).not.toBe(read!.n);
  });

  it("refuses forged, altered or foreign values", () => {
    const state = signInstallState(ids, secret, now);
    expect(verifyInstallState(state, otherSecret, now)).toBeNull();
    const [payload, mac] = state.split(".");
    const altered = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(payload!, "base64url").toString()), w: "cother" })).toString("base64url");
    expect(verifyInstallState(`${altered}.${mac}`, secret, now)).toBeNull();
    expect(verifyInstallState("", secret, now)).toBeNull();
    expect(verifyInstallState("a.b.c", secret, now)).toBeNull();
    expect(verifyInstallState(null, secret, now)).toBeNull();
    // A pick ticket is not a state, and the other way round.
    const ticket = signPickTicket({ ...ids, choices: [{ i: 1, l: "acme", t: "Organization" }] }, secret, now);
    expect(verifyInstallState(ticket, secret, now)).toBeNull();
    expect(verifyPickTicket(state, secret, now)).toBeNull();
  });

  it("carries installation choices in a pick ticket", () => {
    const ticket = signPickTicket({ ...ids, choices: [{ i: 7, l: "acme", t: "Organization" }, { i: 9, l: "ada", t: "User" }] }, secret, now);
    expect(verifyPickTicket(ticket, secret, now)?.c.map((choice) => choice.i)).toEqual([7, 9]);
    expect(verifyPickTicket(ticket, secret, now + STATE_TTL_MS + 1)).toBeNull();
  });
});
