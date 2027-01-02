"use client";

import { useId, useState } from "react";
import { createPortal } from "react-dom";

import { Modal } from "@/components/common/Modal";
import { Button } from "@/components/ui/Button";

// Alt text for an image (knowledge FRD, FR-19; NFR-4): asked for as soon as
// an image is added, and again from the image's "Alt text" button. An image
// can be marked decorative instead (screen readers then skip it), and can
// carry a caption shown under it.
export const ALT_MAX = 250;
export const CAPTION_MAX = 300;

export type ImageText = { alt: string | null; decorative: boolean; caption: string | null };

export function AltTextDialog({ initial, onSave, onClose }: { initial: ImageText; onSave: (value: ImageText) => void; onClose: () => void }) {
  const altId = useId();
  const captionId = useId();
  const hintId = useId();
  const [alt, setAlt] = useState(initial.alt ?? "");
  const [decorative, setDecorative] = useState(initial.decorative);
  const [caption, setCaption] = useState(initial.caption ?? "");
  const missing = !decorative && !alt.trim();

  const dialog = <Modal title="Describe this image" description="Alt text tells people using a screen reader what the image shows." onClose={onClose}>
    <form
      className="mt-5 flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (missing) return;
        onSave({ alt: decorative ? null : alt.trim().slice(0, ALT_MAX), decorative, caption: caption.trim() ? caption.trim().slice(0, CAPTION_MAX) : null });
      }}
    >
      <div className="flex flex-col gap-1.5">
        <label htmlFor={altId} className="text-sm font-medium text-text-primary">Alt text</label>
        <textarea
          id={altId}
          rows={3}
          maxLength={ALT_MAX}
          value={alt}
          disabled={decorative}
          aria-describedby={hintId}
          onChange={(event) => setAlt(event.target.value)}
          className="w-full rounded-lg border border-control-border bg-surface px-3 py-2 text-sm text-text-primary disabled:opacity-60"
        />
        <p id={hintId} className="text-xs text-text-muted">For example: “Bar chart of weekly sign-ups, rising from 40 to 120.”</p>
      </div>
      <label className="flex min-h-6 items-center gap-2.5 text-sm text-text-secondary">
        <input type="checkbox" checked={decorative} onChange={(event) => setDecorative(event.target.checked)} className="size-4 accent-[var(--brand-action)]" />
        Decorative image (screen readers skip it)
      </label>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={captionId} className="text-sm font-medium text-text-primary">Caption <span className="font-normal text-text-muted">(optional)</span></label>
        <input id={captionId} maxLength={CAPTION_MAX} value={caption} onChange={(event) => setCaption(event.target.value)} className="w-full rounded-lg border border-control-border bg-surface px-3 py-2 text-sm text-text-primary" />
      </div>
      {missing ? <p className="text-xs text-text-muted">Write alt text, or mark the image decorative.</p> : null}
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onClose}>Not now</Button>
        <Button type="submit" variant="primary" disabled={missing}>Save</Button>
      </div>
    </form>
  </Modal>;
  return typeof document === "undefined" ? dialog : createPortal(dialog, document.body);
}
