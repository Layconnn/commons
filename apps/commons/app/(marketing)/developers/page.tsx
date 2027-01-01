import type { Metadata } from "next";
import { AlertTriangle, ArrowRight, Gauge, KeyRound, ListOrdered, Repeat2, ShieldCheck } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

import { API_SCOPES } from "@repo/validators/enterprise";

import { Band, Card, display, eyebrow, focus, h2, label, primary, secondary, wrap } from "@/components/marketing/landing";
import { WebhookDocs } from "@/components/marketing/WebhookDocs";
import { API_SCOPE_DESCRIPTIONS } from "@/lib/enterprise/api-scopes";
import { API_RATE, PERSONAL_TOKENS_PER_PERSON, WORKSPACE_TOKENS_PER_WORKSPACE } from "@/lib/enterprise/limits";
import { ENDPOINT_LIST, REST_ERROR_STATUS, type RestErrorCode } from "@/server/rest/endpoints";

export const metadata: Metadata = {
  title: "Developers | Commons",
  description: "The Commons API: read decisions, discussions, pages, tasks and activity, propose decisions and post from scripts. Authentication, scopes, pagination, errors, rate limits, idempotency and webhooks.",
};

// The developers page (H7 FR-40). The endpoint table, scopes, limits and
// error codes come from the code the API runs on, so they can't go stale.
const MUTED = "text-[15px] leading-relaxed text-[var(--mk-muted)] sm:text-base";
const code = "rounded-sm bg-[color-mix(in_srgb,var(--mk-ink)_8%,transparent)] px-1.5 py-0.5 font-mono text-[0.85em] text-[var(--mk-ink)] wrap-anywhere";

const ERRORS: Record<RestErrorCode, string> = {
  unauthorized: "The token is missing, malformed, unknown, expired or revoked.",
  forbidden: "The token's person may not do this here, or an admin revoked the token for this workspace.",
  insufficient_scope: "The token does not have the scope this endpoint needs.",
  not_found: "There is no such endpoint or item, or the token may not read it.",
  invalid_request: "A parameter or field is not valid. fields names each one.",
  rate_limited: "Too many requests. Retry-After says how many seconds to wait.",
  conflict: "It clashes with the current state, or an Idempotency-Key was reused for a different request.",
  internal: "Something went wrong in Commons. Quote the requestId if you report it.",
};

// Scrolls inside its own frame, by keyboard too, so the page never scrolls sideways.
function Code({ title, children }: { title: string; children: string }) {
  return <figure className="m-0 min-w-0">
    <figcaption className={label}>{title}</figcaption>
    <pre role="region" tabIndex={0} aria-label={title} className={`border border-border bg-surface mt-2.5 overflow-x-auto rounded-sm p-5 font-mono text-[13px] leading-relaxed text-[var(--mk-ink)] ${focus}`}>{children}</pre>
  </figure>;
}

function Section({ id, name, title, children }: { id: string; name: string; title: string; children: ReactNode }) {
  return <section id={id} aria-labelledby={`${id}-title`} className={`${wrap} mt-20 scroll-mt-24 sm:mt-24`}>
    <span className={label}>{name}</span>
    <h2 id={`${id}-title`} className={`${h2} mt-3.5`}>{title}</h2>
    {children}
  </section>;
}

function Table({ title, head, children }: { title: string; head: string[]; children: ReactNode }) {
  return <div role="region" aria-label={title} tabIndex={0} className={`border border-border bg-surface mt-8 overflow-x-auto rounded-sm ${focus}`}>
    <table className="w-full min-w-[640px] border-collapse text-left text-[15px]">
      <thead><tr>{head.map((cell) => <th key={cell} scope="col" className="px-5 py-3.5 text-sm font-semibold text-[var(--mk-ink)]">{cell}</th>)}</tr></thead>
      <tbody>{children}</tbody>
    </table>
  </div>;
}
const row = "border-t border-[color-mix(in_srgb,var(--mk-ink)_12%,transparent)] align-top";
const cell = "px-5 py-3.5 text-[var(--mk-muted)]";

export default function Developers() {
  return <>
    <Band top>
      <section className={`${wrap} pt-16 sm:pt-20`}>
        <span className={eyebrow}>Developers</span>
        <h1 className={`${display} mt-5 max-w-[16ch] text-[clamp(3rem,7vw,5.5rem)]`}>Your decisions, in your tools.</h1>
        <p className="mt-6 max-w-[60ch] text-[17px] leading-relaxed text-[var(--mk-muted)] sm:text-[19px]">Read decisions, discussions, pages, tasks and activity over plain HTTP. Propose decisions and post from scripts. Everything a script writes shows as the person who owns its token, marked &ldquo;via API&rdquo;.</p>
        <div className="mt-8 flex flex-wrap gap-3">
          <Link href="/settings/api-tokens" className={primary}>Create a token<ArrowRight size={17} aria-hidden="true" /></Link>
          <a href="/api/v1/openapi.json" className={secondary}>OpenAPI 3.1 document</a>
        </div>
      </section>
    </Band>

    <Section id="start" name="First request" title="One token, one header.">
      <p className={`${MUTED} mt-5 max-w-[65ch]`}>Create a token in Settings, API tokens, and send it as a bearer token, here from an environment variable. The base address is <code className={code}>/api/v1</code> on this site; requests and answers are JSON.</p>
      <div className="mt-8 grid min-w-0 gap-6 lg:grid-cols-2">
        <Code title="List what was decided">{`curl "https://<this site>/api/v1/workspaces/<id>/decisions?status=DECIDED" \\
  -H "Authorization: Bearer $COMMONS_TOKEN"`}</Code>
        <Code title="Propose a decision from a discussion">{`curl -X POST "https://<this site>/api/v1/workspaces/<id>/decisions" \\
  -H "Authorization: Bearer $COMMONS_TOKEN" \\
  -H "Content-Type: application/json" \\
  -H "Idempotency-Key: release-2027-01" \\
  -d '{"discussionId": "<id>",
       "question": "Do we ship on Friday?",
       "outcome": "Yes, after the last check passes."}'`}</Code>
      </div>
    </Section>

    <Section id="authentication" name="Authentication and scopes" title="Two kinds of token.">
      <div className="mt-8 grid gap-4 sm:grid-cols-2">
        <Card icon={KeyRound} title="Personal tokens">Act as you, in the workspaces you choose: they read what you can read and write as you. Created in Settings, up to {PERSONAL_TOKENS_PER_PERSON} active, for 30, 90 or 365 days. They stop when you leave a workspace or lose API access there.</Card>
        <Card icon={ShieldCheck} title="Workspace tokens">Belong to a workspace and can only read, and only what every member can: never private pages, private channels or email addresses. Created by people who manage integrations, up to {WORKSPACE_TOKENS_PER_WORKSPACE} active.</Card>
      </div>
      <p className={`${MUTED} mt-6 max-w-[65ch]`}>A token is shown once when you create it and stored only as a hash. Revoking it takes effect on the next request.</p>
      <Table title="Scopes" head={["Scope", "What it allows"]}>
        {API_SCOPES.map((scope) => <tr key={scope} className={row}><td className={cell}><code className={code}>{scope}</code></td><td className={cell}>{API_SCOPE_DESCRIPTIONS[scope]}{scope === "audit:read" ? " Workspace tokens only." : scope === "read" ? "" : " Personal tokens only."}</td></tr>)}
      </Table>
    </Section>

    <Section id="endpoints" name="Endpoints" title="What you can call.">
      <p className={`${MUTED} mt-5 max-w-[65ch]`}>Every parameter, field and response is described in the <a href="/api/v1/openapi.json" className="font-medium text-[var(--mk-ink)] underline underline-offset-4">OpenAPI document</a>, which most API clients and code generators can import.</p>
      <Table title="Endpoints" head={["Request", "What it does", "Scope"]}>
        {ENDPOINT_LIST.map(([operation, route]) => <tr key={operation} className={row}>
          <td className={cell}><code className={`${code} whitespace-nowrap`}>{route.method} {route.path}</code></td>
          <td className={cell}>{route.summary}</td>
          <td className={cell}>{route.scope ? <code className={`${code} whitespace-nowrap`}>{route.scope}</code> : "Any"}</td>
        </tr>)}
      </Table>
    </Section>

    <Section id="conventions" name="Conventions" title="The same rules everywhere.">
      <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Card compact icon={ListOrdered} title="Pagination">Lists answer with data and nextCursor. Pass nextCursor back as cursor until it is null. limit is 50 unless you choose 1 to 100.</Card>
        <Card compact icon={Gauge} title="Rate limits">{API_RATE.perToken} requests a minute for each token, {API_RATE.writesPerToken} of them writes, and {API_RATE.perWorkspace} a minute for a workspace. X-RateLimit-Limit, X-RateLimit-Remaining and X-RateLimit-Reset say where you stand.</Card>
        <Card compact icon={Repeat2} title="Idempotency">Send an Idempotency-Key of 8 to 128 characters with a write. Repeating the request within 24 hours returns the first answer and creates nothing new.</Card>
      </div>
      <div className="mt-8 grid min-w-0 gap-6 lg:grid-cols-2">
        <Code title="A list">{`{
  "data": [{ "id": "...", "question": "...", "status": "DECIDED" }],
  "nextCursor": "Y21..."
}`}</Code>
        <Code title="An error">{`{
  "error": {
    "code": "invalid_request",
    "message": "Some fields are not valid.",
    "requestId": "...",
    "fields": { "question": "..." }
  }
}`}</Code>
      </div>
    </Section>

    <Section id="errors" name="Errors" title="Eight codes, always the same shape.">
      <p className={`${MUTED} mt-5 flex max-w-[65ch] items-start gap-2.5`}><AlertTriangle size={18} aria-hidden="true" className="mt-1 shrink-0 text-[var(--mk-accent)]" />Check the code, not the message: messages may be reworded. Every answer carries an X-Request-Id.</p>
      <Table title="Error codes" head={["Status", "Code", "What happened"]}>
        {(Object.keys(ERRORS) as RestErrorCode[]).map((name) => <tr key={name} className={row}><td className={cell}>{REST_ERROR_STATUS[name]}</td><td className={cell}><code className={code}>{name}</code></td><td className={cell}>{ERRORS[name]}</td></tr>)}
      </Table>
    </Section>

    {/* Webhooks and signatures (FR-44). */}
    <div className={`${wrap} mt-20 sm:mt-24`}><WebhookDocs /></div>
  </>;
}
