"use client";

import { Download, Share } from "lucide-react";
import { useId, useState, useSyncExternalStore } from "react";

import { menuItemClasses } from "@/components/ui/overlay";
import { isAppleMobile } from "@/lib/pwa/device";
import { isStandalone, useInstallPrompt } from "@/lib/pwa/install";

const noChanges = () => () => undefined;
const appleNotInstalled = () => isAppleMobile(navigator.userAgent, navigator.maxTouchPoints) && !isStandalone();

export type InstallItemProps = {
  onDone?: () => void;
};

// "Install Commons" in the account menu (F14, FR-56): the browser's own
// install offer where there is one; on iPhone and iPad, how to add it to the
// Home Screen. Nothing shows once Commons runs installed or where it can't be.
export function InstallItem({ onDone }: InstallItemProps) {
  const { canPrompt, prompt } = useInstallPrompt();
  const apple = useSyncExternalStore(noChanges, appleNotInstalled, () => false);
  const [explaining, setExplaining] = useState(false);
  const hintId = useId();

  if (canPrompt) {
    return <button type="button" className={`${menuItemClasses} mt-1.5`} onClick={() => void prompt().finally(() => onDone?.())}>
      <Download size={16} aria-hidden="true" />Install Commons
    </button>;
  }
  if (!apple) return null;
  return <div className="mt-1.5">
    <button type="button" className={menuItemClasses} aria-expanded={explaining} aria-controls={hintId} onClick={() => setExplaining((open) => !open)}>
      <Download size={16} aria-hidden="true" />Install Commons
    </button>
    <p id={hintId} hidden={!explaining} className="px-2.5 pb-2 pt-1 text-xs leading-5 text-text-muted">
      Tap <Share size={13} aria-hidden="true" className="inline align-[-2px]" /> Share, then <strong className="font-medium text-text-secondary">Add to Home Screen</strong>.
    </p>
  </div>;
}
