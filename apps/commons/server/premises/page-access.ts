import { headers } from "next/headers";
import { cache } from "react";

import { resolveAuthenticatedUser } from "../middleware/auth";
import { curatorState, type CuratorState } from "./curator";

// Who is opening a curator's page, asked once for each request, so a real 404
// goes out before anything is drawn (Public Premises FR-17). The procedures ask
// again: this only decides what the page shows. "signed_out" is an address
// opened with a stale cookie; the signed-in shell sends them to sign in.
export const curatorForPage = cache(async (): Promise<CuratorState | "signed_out"> => {
  const user = await resolveAuthenticatedUser(new Headers(await headers()));
  return user ? curatorState(user.id) : "signed_out";
});
