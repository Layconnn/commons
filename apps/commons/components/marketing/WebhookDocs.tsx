import { WEBHOOK_RETRY_SCHEDULE_MS, WEBHOOK_TIMEOUT_MS } from "@/lib/enterprise/limits";
import { PAYLOAD_EXAMPLE, VERIFY_EXAMPLE } from "@/lib/enterprise/webhook-example";
import { CATALOG_BY_AREA } from "@/lib/enterprise/webhook-labels";

import { focus, h2, label } from "./landing";

// "Webhooks and signatures" on the developers page (H7 FR-40, FR-42 to
// FR-45): how deliveries look, how to check them, when they are retried and
// every event type. The numbers, the catalog and the example come from the
// code that sends deliveries.

const text = "max-w-[68ch] text-base leading-relaxed text-[var(--mk-muted)]";
const h3 = "font-serif text-[1.3125rem] leading-snug text-[var(--mk-ink)]";
const code = "font-mono text-[0.9em] text-[var(--mk-ink)]";

function CodeBlock({ name, children }: { name: string; children: string }) {
  return <div role="region" aria-label={name} tabIndex={0} className={`glass mt-4 overflow-x-auto rounded-sm ${focus}`}>
    <pre className="m-0 p-5 font-mono text-[13px] leading-6 text-[var(--mk-ink)]"><code>{children}</code></pre>
  </div>;
}

const HEADERS: ReadonlyArray<readonly [string, string]> = [
  ["Commons-Event", "The event type, such as decision.finalized."],
  ["Commons-Delivery", "The event’s id. It stays the same when a delivery is retried or sent again."],
  ["Commons-Signature", "t=<unix seconds>,v1=<signature>. Two v1 values for 24 hours after the secret is rotated."],
  ["User-Agent", "Commons-Webhooks/1"],
];

export function WebhookDocs() {
  return <section id="webhooks" aria-labelledby="webhooks-title" className="scroll-mt-28">
    <p className={label}>Webhooks</p>
    <h2 id="webhooks-title" className={`${h2} mt-3`}>Webhooks and signatures</h2>
    <p className={`${text} mt-5`}>A webhook tells your system when something happens in a workspace. An owner or admin adds an address in workspace settings, under Webhooks, and chooses the events. Commons then sends a <code className={code}>POST</code> request with a JSON body for each one.</p>

    <h3 className={`${h3} mt-10`}>What you receive</h3>
    <p className={`${text} mt-3`}>Who did what, with titles and links. Text, emails and anything private are never included; read those through the API, which checks permissions.</p>
    <CodeBlock name="Example event">{PAYLOAD_EXAMPLE}</CodeBlock>
    <dl className="mt-5 grid gap-3 sm:grid-cols-2">
      {HEADERS.map(([name, meaning]) => <div key={name} className="glass rounded-sm p-4">
        <dt className="font-mono text-[13px] font-medium text-[var(--mk-ink)]">{name}</dt>
        <dd className="m-0 mt-1 text-[15px] leading-relaxed text-[var(--mk-muted)]">{meaning}</dd>
      </div>)}
    </dl>

    <h3 className={`${h3} mt-10`}>Check the signature</h3>
    <p className={`${text} mt-3`}>The signature is an HMAC-SHA256, in hex, of the timestamp, a full stop and the raw body. The key is the whole signing secret, including <code className={code}>whsec_</code>. Refuse requests older than 5 minutes. In Node:</p>
    <CodeBlock name="Checking a signature in Node">{VERIFY_EXAMPLE}</CodeBlock>

    <h3 className={`${h3} mt-10`}>Answering and retries</h3>
    <ul className={`${text} mt-3 grid list-disc gap-2 pl-5`}>
      <li>Answer with any 2xx status within {WEBHOOK_TIMEOUT_MS / 1000} seconds. Do slow work afterwards.</li>
      <li>Anything else, including a redirect, is tried again after about 1 minute, 10 minutes, 1 hour, 4 hours and 12 hours: {WEBHOOK_RETRY_SCHEDULE_MS.length} attempts in all.</li>
      <li>The same event can arrive more than once, and events can arrive out of order. Use <code className={code}>Commons-Delivery</code> to skip ones you have handled.</li>
      <li>An endpoint that fails for 3 days, or for 50 deliveries in a row, is turned off, and the people who manage it are told.</li>
      <li>Addresses must be public and use https, on port 443 or a port from 1024 up.</li>
    </ul>

    <h3 className={`${h3} mt-10`}>Event types</h3>
    <div className="mt-4 grid gap-6 md:grid-cols-2">
      {CATALOG_BY_AREA.map(({ area, label: name, entries }) => <div key={area} className="min-w-0">
        <h4 className={label}>{name}</h4>
        <dl className="mt-3 grid gap-2.5">
          {entries.map((entry) => <div key={entry.type}>
            <dt className="font-mono text-[13px] text-[var(--mk-ink)] wrap-anywhere">{entry.type}</dt>
            <dd className="m-0 text-[15px] leading-relaxed text-[var(--mk-muted)]">{entry.description}</dd>
          </div>)}
        </dl>
      </div>)}
    </div>
    <p className={`${text} mt-6`}><code className={code}>ping</code> is sent when someone presses Send test event. It is tried once.</p>
  </section>;
}
