"use client";

import { Popover, Portal } from "@chakra-ui/react";
import { SmilePlus } from "lucide-react";
import { useId, useState, type FormEvent } from "react";

import { isSingleEmoji } from "@repo/validators/page";
import { floatPanelClasses } from "@/components/ui/overlay";

import { fieldClasses } from "./pageUI";

// A page's icon (knowledge FRD, F1, FR-4): one emoji, or none. A grid of
// common ones, any other emoji typed or pasted, and Remove.
export const COMMON_ICONS = [
  "📄", "📝", "📌", "📎", "📚", "📖", "🗂️", "🗒️", "📋", "📊", "📈", "🧭",
  "💡", "🎯", "🚀", "✅", "⚖️", "🔒", "🔑", "🛠️", "⚙️", "🧪", "🐞", "🔥",
  "📣", "🗓️", "⏰", "🤝", "👥", "🙋", "💬", "❓", "⭐", "🌱", "🌍", "🏁",
] as const;

export type IconPickerProps = {
  icon: string | null;
  onChange: (icon: string | null) => void;
  disabled?: boolean;
  // The page's title, for the button's name.
  pageTitle: string;
};

export function IconPicker({ icon, onChange, disabled = false, pageTitle }: IconPickerProps) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const ids = { typed: useId(), problem: useId(), grid: useId() };

  const choose = (value: string | null) => {
    onChange(value);
    setOpen(false);
    setTyped("");
    setProblem(null);
  };
  const submitTyped = (event: FormEvent) => {
    event.preventDefault();
    const value = typed.trim();
    if (!isSingleEmoji(value)) { setProblem("Choose one emoji."); return; }
    choose(value);
  };

  if (disabled) return icon ? <span aria-hidden="true" className="block text-[2.75rem] leading-none">{icon}</span> : null;

  return <Popover.Root open={open} onOpenChange={(details) => setOpen(details.open)} positioning={{ placement: "bottom-start", strategy: "fixed", gutter: 6 }}>
    <Popover.Trigger asChild>
      {icon
        ? <button type="button" aria-label={`Change the icon of ${pageTitle}`} title="Change icon" className="grid size-14 place-items-center rounded-xl text-[2.75rem] leading-none transition-colors duration-150 ease-out hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-focus-ring">{icon}</button>
        : <button type="button" className="-ml-2 inline-flex min-h-9 pointer-coarse:min-h-11 items-center gap-1.5 rounded-lg px-2 text-sm text-text-muted transition-colors duration-150 ease-out hover:bg-surface-hover hover:text-text-primary focus-visible:outline-2 focus-visible:outline-focus-ring"><SmilePlus size={15} aria-hidden="true" />Add icon</button>}
    </Popover.Trigger>
    <Portal>
      <Popover.Positioner className="z-50">
        <Popover.Content unstyled className={`${floatPanelClasses} w-[min(20rem,calc(100vw-1rem))] p-3`}>
          <div className="flex items-center justify-between gap-2">
            <Popover.Title className="text-sm font-medium text-text-primary">Page icon</Popover.Title>
            {icon ? <button type="button" onClick={() => choose(null)} className="min-h-9 pointer-coarse:min-h-11 rounded-lg px-2 text-xs font-medium text-text-secondary hover:bg-surface-hover hover:text-text-primary focus-visible:outline-2 focus-visible:outline-focus-ring">Remove</button> : null}
          </div>
          <div id={ids.grid} role="group" aria-label="Common icons" className="mt-2 grid grid-cols-6 gap-1">
            {COMMON_ICONS.map((emoji) => <button key={emoji} type="button" onClick={() => choose(emoji)} aria-label={`Use ${emoji}`} aria-pressed={icon === emoji}
              className={`grid size-10 place-items-center rounded-lg text-xl transition-colors duration-150 ease-out hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-focus-ring ${icon === emoji ? "bg-callout ring-1 ring-callout-line" : ""}`}>{emoji}</button>)}
          </div>
          <form onSubmit={submitTyped} className="mt-3 flex items-start gap-2 border-t border-border-subtle pt-3">
            <div className="min-w-0 flex-1">
              <label htmlFor={ids.typed} className="sr-only">Any emoji</label>
              <input id={ids.typed} value={typed} onChange={(event) => { setTyped(event.target.value); setProblem(null); }} placeholder="Type or paste an emoji" maxLength={16} autoComplete="off"
                aria-invalid={Boolean(problem)} aria-describedby={problem ? ids.problem : undefined} className={fieldClasses} />
              {problem ? <p id={ids.problem} role="alert" className="mt-1 text-xs text-danger">{problem}</p> : null}
            </div>
            <button type="submit" className="min-h-9 pointer-coarse:min-h-11 shrink-0 rounded-sm border border-border bg-surface px-3 text-sm font-medium text-text-primary hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-focus-ring">Use</button>
          </form>
        </Popover.Content>
      </Popover.Positioner>
    </Portal>
  </Popover.Root>;
}
