import { TRPCError } from "@trpc/server";
import type { z } from "zod";

import { AppError } from "../errors/app-error";
import type { RestErrorCode } from "./endpoints";

// The REST API's errors (H7 FRD, FR-37): one shape and a fixed set of codes,
// each with one HTTP status.
export class RestError extends Error {
  constructor(public readonly code: RestErrorCode, message: string, public readonly fields?: Record<string, string>) {
    super(message);
  }
}

export const notFound = (what: string) => new RestError("not_found", `${what} not found.`);

// { "question": "Required" }: the first problem of each field.
export function invalidRequest(error: z.ZodError, where: "query" | "body"): RestError {
  const fields: Record<string, string> = {};
  for (const issue of error.issues) {
    // An unknown field is named itself, not the object it was sent in.
    const names = issue.code === "unrecognized_keys" ? issue.keys.map((key) => [...issue.path, key].join(".")) : [issue.path.join(".") || where];
    for (const name of names) fields[name] ??= issue.code === "unrecognized_keys" ? "Unknown field." : issue.message;
  }
  return new RestError("invalid_request", where === "query" ? "Some query parameters are not valid." : "Some fields are not valid.", fields);
}

const BY_APP_CODE: Readonly<Record<AppError["code"], RestErrorCode>> = {
  UNAUTHORIZED: "unauthorized", FORBIDDEN: "forbidden", NOT_FOUND: "not_found", CONFLICT: "conflict", BAD_REQUEST: "invalid_request",
  PRECONDITION_FAILED: "conflict", SERVICE_UNAVAILABLE: "internal", INTERNAL: "internal",
};

// A service's refusal in the API's words, or null for a failure to report.
export function toRestError(error: unknown): RestError | null {
  if (error instanceof RestError) return error;
  if (error instanceof AppError) {
    const code = BY_APP_CODE[error.code];
    return code === "internal" ? null : new RestError(code, error.message);
  }
  if (error instanceof TRPCError && error.code === "TOO_MANY_REQUESTS") return new RestError("rate_limited", "Too many requests. Try again in a minute.");
  return null;
}
