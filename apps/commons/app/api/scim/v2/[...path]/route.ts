import { handleScim } from "../../../../../server/scim/router";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// SCIM 2.0 Users (H7 FRD, FR-65 to FR-69; TDD, APIs), authenticated by a SCIM
// token and nothing else. Methods an address doesn't take answer 405 in
// SCIM's own error format.
export { handleScim as GET, handleScim as POST, handleScim as PUT, handleScim as PATCH, handleScim as DELETE };
