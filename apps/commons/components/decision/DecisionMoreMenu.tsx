"use client";

import { Menu, Portal } from "@chakra-ui/react";
import { ChevronDown } from "lucide-react";
import { forwardRef, type ReactNode } from "react";

import { buttonClasses } from "@/components/ui/Button";
import { floatPanelClasses } from "@/components/ui/overlay";

// The record's other actions (arch redesign FRD, FR-24): the top bar keeps
// Save and the next step, so it stays on one line at every width.
export const DecisionMoreMenu = forwardRef<HTMLButtonElement, { children: ReactNode }>(function DecisionMoreMenu({ children }, ref) {
  return <Menu.Root positioning={{ placement: "bottom-end", strategy: "fixed" }}>
    <Menu.Trigger asChild>
      <button ref={ref} type="button" className={buttonClasses({ variant: "secondary" })}>More<span className="sr-only"> actions</span><ChevronDown size={15} aria-hidden="true" /></button>
    </Menu.Trigger>
    <Portal><Menu.Positioner className="z-50"><Menu.Content unstyled className={`${floatPanelClasses} min-w-60 p-1`}>{children}</Menu.Content></Menu.Positioner></Portal>
  </Menu.Root>;
});
