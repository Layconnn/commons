// The token that goes with every change (#530). The server compares it with
// the csrf_token cookie, which scripts cannot read, so each tab keeps its own
// copy in sessionStorage. Signing in fills the copy only in that tab; any
// other tab asks /api/auth/csrf when it has none, or when its copy turns out
// to be old because another tab signed in again.

const STORAGE_KEY = "csrf_token";
const TOKEN_URL = "/api/auth/csrf";
const TOKEN_TIMEOUT_MS = 10_000;

// Who this tab's page was loaded for. A tab still showing one person must not
// save as another who has since signed in from a different tab.
let account: string | null = null;
// Moves on when this tab signs in or out, so an answer already on its way
// cannot bring back the token of the session before.
let generation = 0;
let pending: Promise<string | null> | null = null;

export class OtherAccountError extends Error {
  constructor() {
    super("You signed in to a different account in another tab. Reload this page to continue.");
    this.name = "OtherAccountError";
  }
}

export function readCsrfToken(): string | null {
  try {
    return sessionStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

function write(token: string | null): void {
  try {
    if (token) sessionStorage.setItem(STORAGE_KEY, token);
    else sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // No storage: each change asks for the token instead.
  }
}

// This tab signed in.
export function storeCsrfToken(token: string): void {
  generation += 1;
  account = null;
  write(token);
}

// This tab signed out.
export function clearCsrfToken(): void {
  generation += 1;
  account = null;
  write(null);
}

// The first account the tab shows stays its account until it signs in or out.
export function rememberAccount(userId: string): void {
  account ??= userId;
}

export function forgetAccount(): void {
  account = null;
}

async function load(): Promise<string | null> {
  const started = generation;
  let current: { csrfToken: string; userId: string } | null = null;
  try {
    const response = await fetch(TOKEN_URL, { cache: "no-store", credentials: "same-origin", signal: AbortSignal.timeout(TOKEN_TIMEOUT_MS) });
    if (response.status === 200) current = await response.json() as { csrfToken: string; userId: string };
  } catch {
    // Unreachable: the change goes without a token and the server answers it.
  }
  if (started !== generation) return readCsrfToken();
  if (!current) return null;
  if (account && current.userId !== account) throw new OtherAccountError();
  write(current.csrfToken);
  return current.csrfToken;
}

// One request however many changes are waiting for it.
function fetchCsrfToken(): Promise<string | null> {
  pending ??= load().finally(() => { pending = null; });
  return pending;
}

function withToken(init: RequestInit | undefined, token: string | null): RequestInit {
  const headers = new Headers(init?.headers);
  if (token) headers.set("x-csrf-token", token);
  return { ...init, headers };
}

// True only if every call in the response was refused for its token, so none
// of them ran. A batch answers with one entry per call.
async function everyCallRefused(response: Response): Promise<boolean> {
  // A batch whose calls ended differently answers 207.
  if (response.status !== 403) return false;
  const body: unknown = await response.clone().json().catch(() => null);
  const calls = (Array.isArray(body) ? body : [body]) as Array<{ error?: { json?: { data?: { csrfRefused?: unknown } } } } | null>;
  return calls.length > 0 && calls.every((call) => call?.error?.json?.data?.csrfRefused === true);
}

// fetch for the tRPC client: queries pass through, changes carry the token. A
// request refused only for an old token is sent once more with the current one.
export async function csrfFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  if ((init?.method ?? "GET").toUpperCase() === "GET") return fetch(input, init);
  const sent = readCsrfToken() ?? await fetchCsrfToken();
  const response = await fetch(input, withToken(init, sent));
  if (!await everyCallRefused(response)) return response;
  // Another change may have brought the current token already.
  const stored = readCsrfToken();
  const fresh = stored && stored !== sent ? stored : await fetchCsrfToken();
  if (!fresh || fresh === sent) return response;
  return fetch(input, withToken(init, fresh));
}
