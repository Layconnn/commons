import { WEBHOOK_RETRY_SCHEDULE_MS, WEBHOOK_TIMEOUT_MS } from "@/lib/enterprise/limits";
import { PAYLOAD_EXAMPLE, VERIFY_EXAMPLE } from "@/lib/enterprise/webhook-example";
import { CATALOG_BY_AREA } from "@/lib/enterprise/webhook-labels";

import { focus, label, sectionTitle } from "./landing";

// "Webhooks and signatures" on the developers page (H7 FR-40, FR-42 to
// FR-45): how deliveries look, how to check them, when they are retried and
// every event type. The numbers, the catalog and the example come from the
// code that sends deliveries.

const text = "max-w-[65ch] text-pretty text-lg leading-[1.55]";
const h3 = "text-balance font-serif text-[1.5625rem] leading-[1.25]";
// Words on the left, what they describe on the right, under one line.
const part = "mt-12 grid min-w-0 gap-x-16 gap-y-6 border-t border-[var(--mk-line)] pt-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)]";
const code = "font-mono text-[0.9em] text-[var(--mk-ink)]";

function CodeBlock({ name, children }: { name: string; children: string }) {
  return <div role="region" aria-label={name} tabIndex={0} className={`overflow-x-auto rounded-sm border border-[var(--mk-line)] bg-[var(--mk-card)] ${focus}`}>
    <pre className="m-0 p-5 font-mono text-[15px] leading-relaxed text-[var(--mk-ink)]"><code>{children}</code></pre>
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
    <h2 id="webhooks-title" className={`${sectionTitle} mt-3`}>Webhooks and signatures</h2>
    <p className={`${text} mt-5`}>A webhook tells your system when something happens in a workspace. An owner or admin adds an address in workspace settings, under Webhooks, and chooses the events. Commons then sends a <code className={code}>POST</code> request with a JSON body for each one.</p>

    <div className={part}><div className="min-w-0">
    <h3 className={h3}>What you receive</h3>
    <p className={`${text} mt-3`}>Who did what, with titles and links. Text, emails and anything private are never included; read those through the API, which checks permissions.</p>
    <dl className="mt-6">
      {HEADERS.map(([name, meaning]) => <div key={name} className="border-t border-[var(--mk-line)] py-3">
        <dt className="font-mono text-[15px]">{name}</dt>
        <dd className="m-0 mt-0.5 text-base">{meaning}</dd>
      </div>)}
    </dl>
    </div>
    <CodeBlock name="Example event">{PAYLOAD_EXAMPLE}</CodeBlock></div>

    <div className={part}><div className="min-w-0">
    <h3 className={h3}>Check the signature</h3>
    <p className={`${text} mt-3`}>The signature is an HMAC-SHA256, in hex, of the timestamp, a full stop and the raw body. The key is the whole signing secret, including <code className={code}>whsec_</code>. Refuse requests older than 5 minutes. In Node:</p>
    </div>
    <CodeBlock name="Checking a signature in Node">{VERIFY_EXAMPLE}</CodeBlock></div>

    <div className={part}>
    <h3 className={h3}>Answering and retries</h3>
    <ul className={`${text} grid list-disc gap-2 pl-5`}>
      <li>Answer with any 2xx status within {WEBHOOK_TIMEOUT_MS / 1000} seconds. Do slow work afterwards.</li>
      <li>Anything else, including a redirect, is tried again after about 1 minute, 10 minutes, 1 hour, 4 hours and 12 hours: {WEBHOOK_RETRY_SCHEDULE_MS.length} attempts in all.</li>
      <li>The same event can arrive more than once, and events can arrive out of order. Use <code className={code}>Commons-Delivery</code> to skip ones you have handled.</li>
      <li>An endpoint that fails for 3 days, or for 50 deliveries in a row, is turned off, and the people who manage it are told.</li>
      <li>Addresses must be public and use https, on port 443 or a port from 1024 up.</li>
    </ul></div>

    <div className="mt-12 border-t border-[var(--mk-line)] pt-6">
    <h3 className={h3}>Event types</h3>
    <div className="mt-6 grid gap-x-12 gap-y-10 md:grid-cols-2 xl:grid-cols-3">
      {CATALOG_BY_AREA.map(({ area, label: name, entries }) => <div key={area} className="min-w-0">
        <h4 className="text-base font-semibold">{name}</h4>
        <dl className="mt-2">
          {entries.map((entry) => <div key={entry.type} className="border-t border-[var(--mk-line)] py-2.5">
            <dt className="font-mono text-[15px] wrap-anywhere">{entry.type}</dt>
            <dd className="m-0 text-base">{entry.description}</dd>
          </div>)}
        </dl>
      </div>)}
    </div>
    <p className={`${text} mt-6`}><code className={code}>ping</code> is sent when someone presses Send test event. It is tried once.</p></div>
  </section>;
}
