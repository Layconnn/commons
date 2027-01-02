"use client";

import Link from "next/link";
import { Menu, Portal } from "@chakra-ui/react";
import { Ellipsis, type LucideIcon } from "lucide-react";

import { buttonClasses } from "./Button";
import { floatPanelClasses, menuItemClasses } from "./overlay";

// What a person can do to one item of a list. An action that changes
// something opens its own dialog (ActionModal, or a form in a Modal) from
// `onSelect`; one that only goes somewhere has an `href`.
export type RowAction = {
  key: string;
  label: string;
  icon: LucideIcon;
  onSelect?: () => void;
  href?: string;
  /** Opens in a new tab, for links that leave Commons. */
  external?: boolean;
  /** `href` is a file the server sends: a plain link, never fetched ahead. */
  file?: boolean;
  danger?: boolean;
  disabled?: boolean;
};

// Runs after the menu has closed and handed focus back to its button, so the
// dialog it opens keeps the focus, and returns it to that button when done.
export function afterMenu(run: () => void) {
  requestAnimationFrame(() => requestAnimationFrame(run));
}

export function RowMenu({ name, actions, className = "", tabIndex }: {
  /** The item's name: "Actions for Launch plan". */
  name: string;
  actions: RowAction[];
  className?: string;
  /** -1 in a grid that moves focus with the arrow keys. */
  tabIndex?: number;
}) {
  if (!actions.length) return null;
  const firstDanger = actions.findIndex((action) => action.danger);
  return <Menu.Root positioning={{ placement: "bottom-end", strategy: "fixed" }}>
    <Menu.Trigger asChild>
      <button type="button" tabIndex={tabIndex} aria-label={`Actions for ${name}`} title="More actions" className={`grid size-9 shrink-0 place-items-center rounded-sm text-text-secondary hover:bg-surface-active hover:text-text-primary focus-visible:outline-[3px] focus-visible:outline-focus-ring data-[state=open]:bg-surface-active pointer-coarse:size-11 ${className}`}>
        <Ellipsis size={18} aria-hidden="true" />
      </button>
    </Menu.Trigger>
    <Portal>
      <Menu.Positioner className="z-50">
        <Menu.Content unstyled className={`${floatPanelClasses} max-h-[var(--available-height,80dvh)] min-w-52 overflow-y-auto p-1`}>
          {actions.map((action, index) => {
            const Icon = action.icon;
            const look = `${menuItemClasses} cursor-pointer data-[disabled]:cursor-default data-[disabled]:opacity-55 ${action.danger ? "!text-danger" : ""} ${index === firstDanger && index > 0 ? "mt-1 border-t border-border" : ""}`;
            const inside = <><Icon size={15} aria-hidden="true" className="shrink-0" /> {action.label}</>;
            return action.href
              ? <Menu.Item key={action.key} value={action.key} disabled={action.disabled} asChild unstyled className={look}>
                {action.file ? <a href={action.href}>{inside}</a> : <Link href={action.href} {...(action.external ? { target: "_blank", rel: "noreferrer" } : {})}>{inside}</Link>}
              </Menu.Item>
              : <Menu.Item key={action.key} value={action.key} disabled={action.disabled} onSelect={() => { if (action.onSelect) afterMenu(action.onSelect); }} unstyled className={look}>{inside}</Menu.Item>;
          })}
        </Menu.Content>
      </Menu.Positioner>
    </Portal>
  </Menu.Root>;
}

// The action people use most, beside the menu. Its name includes the item's,
// so a list of buttons read aloud makes sense. In a narrow list it is its icon.
export function RowButton({ name, action, className = "" }: { name: string; action: RowAction; className?: string }) {
  const Icon = action.icon;
  const look = buttonClasses({ size: "sm", className: `whitespace-nowrap @max-[42rem]:!size-9 @max-[42rem]:!p-0 pointer-coarse:@max-[42rem]:!size-11 ${action.danger ? "!text-danger" : ""} ${className}` });
  const inside = <><Icon size={15} aria-hidden="true" /><span className="hidden @min-[42rem]:inline">{action.label}</span></>;
  if (action.href && action.file) return <a href={action.href} aria-label={`${action.label}: ${name}`} title={action.label} className={look}>{inside}</a>;
  return action.href
    ? <Link href={action.href} aria-label={`${action.label}: ${name}`} title={action.label} className={look} {...(action.external ? { target: "_blank", rel: "noreferrer" } : {})}>{inside}</Link>
    : <button type="button" aria-label={`${action.label}: ${name}`} title={action.label} disabled={action.disabled} onClick={action.onSelect} className={look}>{inside}</button>;
}
