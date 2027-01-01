import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import { BlockList, isIP } from "node:net";

import { Agent, fetch as undiciFetch, request, type Dispatcher } from "undici";

import { env } from "../env";

// Outbound requests (H7 TDD, Foundation; FRD FR-46, NFR-10): webhooks, OIDC
// discovery, token and JWKS calls. Only https to public addresses: the host
// is resolved once, every address is checked, and the socket connects only
// to a checked address (no second resolution, so DNS rebinding cannot swap
// in an internal one). Redirects are never followed; time and the bytes
// read are bounded. The in-process test receiver and the stand-in issuer
// (OAUTH_TEST_ISSUER) are the only http origins allowed, and only outside
// production. Tests inject a resolver (setResolverForTests); no test
// reaches a real host.

export type NetErrorCode = "refused_address" | "invalid_url" | "timeout" | "redirect" | "tls" | "network" | "too_large";

export class NetError extends Error {
  constructor(public readonly code: NetErrorCode, message: string) {
    super(message);
    this.name = "NetError";
  }
}

const blocked = new BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) blocked.addSubnet(network, prefix, "ipv4");
blocked.addAddress("::", "ipv6");
blocked.addAddress("::1", "ipv6");
for (const [network, prefix] of [["fc00::", 7], ["fe80::", 10], ["ff00::", 8]] as const) blocked.addSubnet(network, prefix, "ipv6");

// Cloud metadata and local names, refused before any lookup.
const BLOCKED_NAMES = new Set(["localhost", "metadata", "metadata.google.internal", "metadata.goog", "instance-data", "instance-data.ec2.internal"]);

export function isBlockedHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  return BLOCKED_NAMES.has(host) || host.endsWith(".localhost") || host.endsWith(".internal");
}

// An IPv4 address carried inside IPv6: mapped (::ffff:a.b.c.d or
// ::ffff:xxxx:xxxx), compatible (::a.b.c.d) or NAT64 (64:ff9b::a.b.c.d).
function embeddedIPv4(ip: string): string | null {
  const lower = ip.toLowerCase();
  const dotted = /^(?:::ffff:|::|64:ff9b::)(\d{1,3}(?:\.\d{1,3}){3})$/.exec(lower);
  if (dotted) return dotted[1]!;
  const hex = /^(?:::ffff:|64:ff9b::)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(lower);
  if (hex) {
    const high = Number.parseInt(hex[1]!, 16);
    const low = Number.parseInt(hex[2]!, 16);
    return [high >> 8, high & 255, low >> 8, low & 255].join(".");
  }
  return null;
}

export function isBlockedAddress(ip: string): boolean {
  const bare = ip.replace(/^\[|\]$/g, "").split("%")[0]!;
  const family = isIP(bare);
  if (family === 4) return blocked.check(bare, "ipv4");
  if (family === 6) {
    const inner = embeddedIPv4(bare);
    if (inner) return isIP(inner) !== 4 || blocked.check(inner, "ipv4");
    return blocked.check(bare, "ipv6");
  }
  // Not an address at all: refuse rather than guess.
  return true;
}

// Origins allowed over http (and to local addresses), outside production only.
const testOrigins = new Set<string>();

export function allowTestOrigin(origin: string): void {
  if (env.NODE_ENV === "production") throw new Error("Test origins are not allowed in production.");
  testOrigins.add(new URL(origin).origin);
}

function isTestOrigin(url: URL): boolean {
  // The browser tests run a production build, so the stand-in issuer follows
  // the rule of server/auth/providers.ts: never on Vercel Production.
  if (env.OAUTH_TEST_ISSUER && process.env.VERCEL_ENV !== "production" && new URL(env.OAUTH_TEST_ISSUER).origin === url.origin) return true;
  return env.NODE_ENV !== "production" && testOrigins.has(url.origin);
}

export type CheckedUrl = { ok: true; url: URL; test: boolean } | { ok: false; reason: "invalid" | "scheme" | "credentials" | "port" | "address" };

// The URL rules checked at save and before every request (FR-46): https
// (http only to a test origin), no credentials, port 443 or 1024 to 65535,
// and no literal internal address or local name.
export function checkPublicUrl(raw: string, options: { allowHttpTest?: boolean } = {}): CheckedUrl {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, reason: "invalid" };
  }
  const test = options.allowHttpTest !== false && isTestOrigin(url);
  if (test) return { ok: true, url, test };
  if (url.protocol !== "https:") return { ok: false, reason: "scheme" };
  if (url.username || url.password) return { ok: false, reason: "credentials" };
  if (url.port) {
    const port = Number(url.port);
    if (port !== 443 && (port < 1024 || port > 65_535)) return { ok: false, reason: "port" };
  }
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (isBlockedHostname(host)) return { ok: false, reason: "address" };
  if (isIP(host) && isBlockedAddress(host)) return { ok: false, reason: "address" };
  return { ok: true, url, test: false };
}

type Resolver = (hostname: string) => Promise<Array<{ address: string; family: number }>>;

const systemResolver: Resolver = (hostname) =>
  new Promise((resolve, reject) => {
    dnsLookup(hostname, { all: true, verbatim: true }, (error, addresses) => (error ? reject(error) : resolve(addresses as LookupAddress[])));
  });

let resolver: Resolver = systemResolver;

// Tests only: answer lookups without DNS. Pass null to restore the system resolver.
export function setResolverForTests(fn: Resolver | null): void {
  resolver = fn ?? systemResolver;
}

// Every address the host resolves to, refused when any is internal.
export async function resolvePublic(hostname: string): Promise<Array<{ address: string; family: number }>> {
  if (isIP(hostname)) {
    if (isBlockedAddress(hostname)) throw new NetError("refused_address", "This address can't receive requests.");
    return [{ address: hostname, family: isIP(hostname) }];
  }
  if (isBlockedHostname(hostname)) throw new NetError("refused_address", "This address can't receive requests.");
  let addresses: Array<{ address: string; family: number }>;
  try {
    addresses = await resolver(hostname);
  } catch {
    throw new NetError("network", "The host could not be resolved.");
  }
  if (!addresses.length) throw new NetError("network", "The host could not be resolved.");
  if (addresses.some((entry) => isBlockedAddress(entry.address))) throw new NetError("refused_address", "This address can't receive requests.");
  return addresses;
}

type LookupCallback = (error: NodeJS.ErrnoException | null, address?: string | LookupAddress[], family?: number) => void;

// The socket's lookup: resolve once, check every address, connect to a checked one.
function checkedLookup(hostname: string, options: { all?: boolean } | number | undefined, callback: LookupCallback): void {
  resolvePublic(hostname).then(
    (addresses) => {
      if (typeof options === "object" && options?.all) callback(null, addresses.map((entry) => ({ address: entry.address, family: entry.family })));
      else callback(null, addresses[0]!.address, addresses[0]!.family);
    },
    (error: NetError) => callback(Object.assign(new Error(error.message), { code: error.code === "refused_address" ? "EREFUSEDADDRESS" : "ENOTFOUND" })),
  );
}

let agent: Agent | null = null;
let testAgent: Agent | null = null;

// An undici Agent that only connects to checked public addresses.
export function safeAgent(): Dispatcher {
  agent ??= new Agent({ connect: { lookup: checkedLookup as never }, connections: 20, keepAliveTimeout: 10_000 });
  return agent;
}

// Test origins skip the address check (they are local by design).
function dispatcherFor(test: boolean): Dispatcher {
  if (!test) return safeAgent();
  testAgent ??= new Agent({ connections: 5 });
  return testAgent;
}

export type SafeResponse = {
  status: number;
  headers: Record<string, string>;
  // The first maxBytes of the body, as text.
  body: string;
  truncated: boolean;
  durationMs: number;
};

function classify(error: unknown): NetError {
  if (error instanceof NetError) return error;
  const code = (error as { code?: string; cause?: { code?: string } })?.code ?? (error as { cause?: { code?: string } })?.cause?.code ?? "";
  if (code === "EREFUSEDADDRESS") return new NetError("refused_address", "This address can't receive requests.");
  if (/TIMEOUT|ABORT/i.test(code) || (error as Error)?.name === "AbortError") return new NetError("timeout", "The request timed out.");
  if (/CERT|SSL|TLS|ERR_TLS/i.test(code)) return new NetError("tls", "The TLS connection failed.");
  return new NetError("network", "The request failed.");
}

export type SafeRequestInit = { method?: "GET" | "POST"; headers?: Record<string, string>; body?: string };

// One request to a public https URL: no redirects, bounded time and bytes.
// A 3xx answer is returned as is; callers count it as a failure (FR-45).
export async function safeRequest(raw: string, init: SafeRequestInit = {}, limits: { timeoutMs: number; maxBytes: number }): Promise<SafeResponse> {
  const checked = checkPublicUrl(raw);
  if (!checked.ok) throw new NetError(checked.reason === "address" ? "refused_address" : "invalid_url", "This address can't receive requests.");
  const started = performance.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), limits.timeoutMs);
  try {
    const response = await request(checked.url, {
      method: init.method ?? "GET",
      headers: init.headers,
      body: init.body,
      dispatcher: dispatcherFor(checked.test),
      signal: controller.signal,
      headersTimeout: limits.timeoutMs,
      bodyTimeout: limits.timeoutMs,
    });
    const chunks: Buffer[] = [];
    let size = 0;
    let truncated = false;
    for await (const chunk of response.body) {
      const buffer = Buffer.from(chunk as Uint8Array);
      const room = limits.maxBytes - size;
      if (buffer.length > room) {
        chunks.push(buffer.subarray(0, Math.max(0, room)));
        size = limits.maxBytes;
        truncated = true;
        response.body.destroy();
        break;
      }
      chunks.push(buffer);
      size += buffer.length;
    }
    const headers: Record<string, string> = {};
    for (const [name, value] of Object.entries(response.headers)) {
      if (value !== undefined) headers[name] = Array.isArray(value) ? value.join(", ") : String(value);
    }
    return { status: response.statusCode, headers, body: Buffer.concat(chunks).toString("utf8"), truncated, durationMs: Math.round(performance.now() - started) };
  } catch (error) {
    throw classify(error);
  } finally {
    clearTimeout(timer);
  }
}

// A fetch with the same protections, for libraries that take a custom fetch
// (openid-client's customFetch). Redirects are refused; the body read is capped.
export async function safeFetch(raw: string | URL, init: RequestInit = {}, limits: { timeoutMs: number; maxBytes: number } = { timeoutMs: 5_000, maxBytes: 256 * 1024 }): Promise<Response> {
  const checked = checkPublicUrl(String(raw));
  if (!checked.ok) throw new NetError(checked.reason === "address" ? "refused_address" : "invalid_url", "This address can't receive requests.");
  const signal = AbortSignal.timeout(limits.timeoutMs);
  try {
    const response = await undiciFetch(checked.url, {
      method: init.method,
      headers: init.headers as Record<string, string> | undefined,
      body: init.body as string | undefined,
      redirect: "manual",
      signal,
      dispatcher: dispatcherFor(checked.test),
    });
    if (response.status >= 300 && response.status < 400) throw new NetError("redirect", "Redirects are not followed.");
    // Read no further than the limit, so a huge answer never fills memory.
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of response.body ?? []) {
      const bytes = chunk as Uint8Array;
      size += bytes.length;
      if (size > limits.maxBytes) throw new NetError("too_large", "The response is too large.");
      chunks.push(bytes);
    }
    const bodyless = response.status === 204 || response.status === 205 || response.status === 304;
    return new Response(bodyless ? null : Buffer.concat(chunks), { status: response.status, headers: response.headers as unknown as HeadersInit });
  } catch (error) {
    throw classify(error);
  }
}
