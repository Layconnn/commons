import { AppError } from "../errors/app-error";
import { parseCookies } from "./cookies";

const CSRF_COOKIE_NAME = "csrf_token";
const CSRF_HEADER_NAME = "x-csrf-token";

export function issueCsrfToken(): string {
  return crypto.randomUUID();
}

// Marks a call refused for its token, before it ran, so the client can tell it
// from any other refusal and send it again with the current token.
export class CsrfRefusal extends Error {
  constructor() {
    super("CSRF token refused.");
    this.name = "CsrfRefusal";
  }
}

export function readCsrfCookie(headers: Headers): string | null {
  return parseCookies(headers.get("cookie"))[CSRF_COOKIE_NAME] || null;
}

export function requireCsrfToken(headers: Headers, requestMethod: string | null): void {
  if (!requestMethod || requestMethod.toUpperCase() === "GET") {
    return;
  }

  const csrfCookie = readCsrfCookie(headers);
  const csrfHeader = headers.get(CSRF_HEADER_NAME);

  if (!csrfCookie || !csrfHeader || csrfCookie !== csrfHeader) {
    throw new AppError("FORBIDDEN", "Invalid CSRF token.", { cause: new CsrfRefusal() });
  }
}

export const csrfCookieName = CSRF_COOKIE_NAME;
