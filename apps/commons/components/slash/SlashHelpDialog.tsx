"use client";

import type { SlashPlace } from "@repo/validators/slash";
import { Modal } from "@/components/common/Modal";
import { DialogLayer } from "@/components/scheduling/DialogLayer";
import { Button } from "@/components/ui/Button";
import { SLASH_GROUPS, SLASH_REGISTRY, usage } from "@/lib/slash/registry";

// /help (FR-54): every command with its arguments and examples, grouped.
// Commands that do not work here are marked, so the list is the same
// everywhere and nothing is a surprise.
const PLACE_NOTE: Record<SlashPlace, string> = {
  channel: "in channels",
  direct: "in direct messages",
  discussion: "in discussions",
};

export function SlashHelpDialog({ place, onClose }: { place: SlashPlace; onClose: () => void }) {
  return <DialogLayer><Modal
    title="Slash commands"
    description={<>Type <kbd className="rounded border border-border-subtle bg-surface-subtle px-1 font-mono text-xs">/</kbd> at the start of a message. Start with <kbd className="rounded border border-border-subtle bg-surface-subtle px-1 font-mono text-xs">{"//"}</kbd> to send text that begins with a slash.</>}
    onClose={onClose}
    initialFocus="[data-autofocus]"
  >
    <div className="space-y-5">
      {SLASH_GROUPS.map((group) => {
        const commands = SLASH_REGISTRY.filter((command) => command.group === group);
        return <section key={group} aria-labelledby={`slash-help-${group.replace(/\W+/g, "-")}`}>
          <h3 id={`slash-help-${group.replace(/\W+/g, "-")}`} className="m-0 font-mono text-[11px] uppercase tracking-[0.08em] text-text-muted">{group}</h3>
          <dl className="m-0 mt-2 divide-y divide-border-subtle rounded-xl border border-border-subtle">
            {commands.map((command) => {
              const here = command.places.includes(place);
              return <div key={command.name} className="min-w-0 px-3.5 py-2.5">
                <dt className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
                  <code className="font-mono text-[0.8125rem] font-semibold text-text-primary wrap-anywhere">{usage(command)}</code>
                  {here ? null : <span className="text-xs text-text-muted">Not available {PLACE_NOTE[place]}</span>}
                </dt>
                <dd className="m-0 mt-0.5 text-sm leading-6 text-text-secondary">
                  {command.description}
                  <span className="mt-0.5 block font-mono text-xs text-text-muted wrap-anywhere">{command.examples.join("  ·  ")}</span>
                </dd>
              </div>;
            })}
          </dl>
        </section>;
      })}
    </div>
    <div className="mt-6 flex justify-end border-t border-border-subtle pt-4">
      <Button variant="primary" onClick={onClose} data-autofocus>Done</Button>
    </div>
  </Modal></DialogLayer>;
}
