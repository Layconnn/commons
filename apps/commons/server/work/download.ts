// File downloads for work routes (ADR export, work TDD, APIs): plain-text
// refusals and attachments that are never cached or sniffed.

const SECURITY_HEADERS = { "cache-control": "private, no-store", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer" } as const;

export function plainResponse(status: number, text: string): Response {
  return new Response(text, { status, headers: { ...SECURITY_HEADERS, "content-type": "text/plain; charset=utf-8" } });
}

// RFC 6266: an ASCII fallback and the UTF-8 name.
export function contentDisposition(fileName: string): string {
  const ascii = fileName.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}

export function attachment(body: BodyInit, contentType: string, fileName: string): Response {
  return new Response(body, { status: 200, headers: { ...SECURITY_HEADERS, "content-type": contentType, "content-disposition": contentDisposition(fileName) } });
}
