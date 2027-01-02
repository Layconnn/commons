import { handleRest } from "../../../../server/rest/router";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// The public REST API v1 (H7 FRD, FR-35 to FR-39; TDD, APIs), authenticated
// by an API token and nothing else. Methods no endpoint uses answer 404 in
// the API's error format too.
export { handleRest as GET, handleRest as POST, handleRest as PUT, handleRest as PATCH, handleRest as DELETE };
