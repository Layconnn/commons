// SCIM errors (H7 FRD, FR-69; RFC 7644, section 3.12): an HTTP status, an
// optional scimType from the RFC's list and a sentence that says what to fix.
export const ERROR_SCHEMA = "urn:ietf:params:scim:api:messages:2.0:Error";

export type ScimErrorType = "invalidFilter" | "invalidSyntax" | "invalidValue" | "uniqueness" | "mutability" | "noTarget";

export class ScimError extends Error {
  constructor(readonly status: number, readonly detail: string, readonly scimType: ScimErrorType | null = null) {
    super(detail);
  }
}

export function scimErrorBody(error: Pick<ScimError, "status" | "detail" | "scimType">) {
  // The RFC sends the status as a string.
  return { schemas: [ERROR_SCHEMA], status: String(error.status), ...(error.scimType ? { scimType: error.scimType } : {}), detail: error.detail };
}
