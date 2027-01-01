// The verification example on the developers page (H7 FRD, FR-44; NFR-11).
// server/webhooks/signature.test.ts runs this exact text against the real
// signatures, so what we publish always works.
export const VERIFY_EXAMPLE = `import { createHmac, timingSafeEqual } from "node:crypto";

const FIVE_MINUTES = 5 * 60;

// rawBody: the request body exactly as received, before parsing it as JSON.
export function isFromCommons(rawBody, signatureHeader, secret) {
  const parts = signatureHeader.split(",").map((part) => part.split("="));
  const timestamp = parts.find(([name]) => name === "t")?.[1];
  const signatures = parts.filter(([name]) => name === "v1").map(([, value]) => value);

  // Refuse old requests, so a copied one can't be sent again later.
  if (!timestamp || Math.abs(Date.now() / 1000 - Number(timestamp)) > FIVE_MINUTES) return false;

  const expected = createHmac("sha256", secret).update(timestamp + "." + rawBody).digest();
  // For 24 hours after a rotation there are two signatures; one match is enough.
  return signatures.some((signature) => {
    const given = Buffer.from(signature, "hex");
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
}`;

export const PAYLOAD_EXAMPLE = `{
  "id": "evt_3q2-7wQx9ZbKc1LmT0aVd5Ef",
  "type": "decision.finalized",
  "createdAt": "2027-01-04T09:30:00.000Z",
  "workspace": { "id": "cmb1x0a2b0000", "name": "Acme Platform" },
  "actor": { "id": "cmb1x0a2b0001", "name": "Ada Lovelace", "role": "ADMIN", "via": "APP", "guest": false },
  "subject": { "type": "decision", "id": "cmb1x0a2b0002", "url": "https://…/decisions/cmb1x0a2b0002" },
  "data": { "question": "Which database?", "status": "DECIDED", "authority": "role:ADMIN" }
}`;
