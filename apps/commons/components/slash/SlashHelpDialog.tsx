"use client";

import type { SlashPlace } from "@repo/validators/slash";
import { Modal } from "@/components/common/Modal";
import { DialogLayer } from "@/components/scheduling/DialogLayer";
import { Button } from "@/components/ui/Button";
import { Kbd } from "@/components/ui/Canopy";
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
    description={<>Type <Kbd>/</Kbd> at the start of a message. Start with <Kbd>{"//"}</Kbd> to send text that begins with a slash.</>}
    onClose={onClose}
    initialFocus="[data-autofocus]"
  >
    <div className="space-y-5">
      {SLASH_GROUPS.map((group) => {
        const commands = SLASH_REGISTRY.filter((command) => command.group === group);
        return <section key={group} aria-labelledby={`slash-help-${group.replace(/\W+/g, "-")}`}>
          <h3 id={`slash-help-${group.replace(/\W+/g, "-")}`} className="type-card-title m-0">{group}</h3>
          <dl className="m-0 mt-2 divide-y divide-border border-y border-border">
            {commands.map((command) => {
              const here = command.places.includes(place);
              return <div key={command.name} className="min-w-0 py-3">
                <dt className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
                  <code className="text-sm font-semibold text-text-primary wrap-anywhere">{usage(command)}</code>
                  {here ? null : <span className="text-xs text-text-muted">Not available {PLACE_NOTE[place]}</span>}
                </dt>
                <dd className="m-0 mt-0.5 text-sm leading-6 text-text-secondary">
                  {command.description}
                  <span className="mt-0.5 block text-xs text-text-muted wrap-anywhere"><code>{command.examples.join("  ·  ")}</code></span>
                </dd>
              </div>;
            })}
          </dl>
        </section>;
      })}
    </div>
    <div className="mt-6 flex justify-end border-t border-border pt-4">
      <Button variant="primary" onClick={onClose} data-autofocus>Done</Button>
    </div>
  </Modal></DialogLayer>;
}
