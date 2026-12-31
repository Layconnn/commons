import type { DocSession } from "@repo/validators/page-doc";

import { PollingTransport, type DocTransport, type DocTransportDeps } from "./transport";

// The live relay for an open page (knowledge TDD, Collaboration; FR-52 to
// FR-55): document changes ("u", from the server, no clientId) and sealed
// cursors ("a", from browsers) on doc:<pageId>, with a pull on gaps, big
// changes, reconnects and focus.
//
// Cross-row stub (row 1): row 9 replaces the body. Until then open pages poll.
export function createLiveTransport(session: Pick<DocSession, "transport" | "key" | "user">, deps: DocTransportDeps): DocTransport {
  void session;
  return new PollingTransport(deps);
}
