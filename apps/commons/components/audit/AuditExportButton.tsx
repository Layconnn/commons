"use client";

import { ChevronDown, Download } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import type { AuditExportFormat, AuditFilters } from "@repo/validators/enterprise";

import { Button } from "@/components/ui/Button";
import { floatPanelClasses, menuItemClasses } from "@/components/ui/overlay";
import { trpc } from "@/lib/trpc/api-client";

const FORMATS: ReadonlyArray<{ format: AuditExportFormat; label: string; help: string }> = [
  { format: "csv", label: "CSV", help: "For spreadsheets" },
  { format: "jsonl", label: "JSON Lines", help: "One JSON object per entry" },
];

// Exports the filtered audit log as CSV or JSON Lines (H7 FR-29): a download
// at once for up to 10,000 entries, or a background export that arrives as a
// notification. The export itself becomes an entry.
export function AuditExportButton({ workspaceId, filters }: { workspaceId: string; filters: AuditFilters }) {
  const utils = trpc.useUtils();
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState("");
  const menu = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const start = trpc.audit.export.useMutation();

  useEffect(() => {
    if (!open) return;
    menu.current?.querySelector<HTMLButtonElement>("[role=menuitem]")?.focus();
    const close = (event: MouseEvent) => {
      if (!menu.current?.contains(event.target as Node) && !trigger.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  const run = async (format: AuditExportFormat) => {
    setOpen(false);
    trigger.current?.focus();
    setMessage("");
    try {
      const result = await start.mutateAsync({ workspaceId, filters, format });
      if ("download" in result) {
        const link = document.createElement("a");
        link.href = result.download.url;
        link.download = "";
        document.body.append(link);
        link.click();
        link.remove();
        setMessage(`Downloading ${result.download.rows.toLocaleString("en")} ${result.download.rows === 1 ? "entry" : "entries"}.`);
      } else {
        setMessage("This export is large, so it's being prepared. You'll get a notification when it's ready.");
        await utils.audit.exports.invalidate({ workspaceId });
      }
    } catch {
      // The message shows below the button.
    }
  };

  return <div className="relative min-w-0">
    <Button
      ref={trigger}
      onClick={() => setOpen((value) => !value)}
      aria-haspopup="menu"
      aria-expanded={open}
      disabled={start.isPending}
      icon={<Download size={15} aria-hidden="true" />}
    >
      {start.isPending ? "Exporting…" : "Export"}<ChevronDown size={14} aria-hidden="true" />
    </Button>
    {open ? <div
      ref={menu}
      role="menu"
      aria-label="Export format"
      onKeyDown={(event) => {
        if (event.key === "Escape") { event.preventDefault(); setOpen(false); trigger.current?.focus(); }
        if (event.key === "Tab") setOpen(false);
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault();
          const items = Array.from(menu.current?.querySelectorAll<HTMLButtonElement>("[role=menuitem]") ?? []);
          const index = items.indexOf(document.activeElement as HTMLButtonElement);
          items[(index + (event.key === "ArrowDown" ? 1 : items.length - 1)) % items.length]?.focus();
        }
      }}
      className={`${floatPanelClasses} absolute left-0 z-30 mt-1.5 w-60 p-1.5 sm:left-auto sm:right-0`}
    >
      {FORMATS.map(({ format, label, help }) => <button key={format} type="button" role="menuitem" onClick={() => void run(format)} className={`${menuItemClasses} justify-between`}>
        <span className="font-medium text-text-primary">{label}</span><span className="text-xs">{help}</span>
      </button>)}
    </div> : null}
    <p role="status" className={message ? "m-0 mt-2 max-w-[22rem] text-xs text-text-secondary" : "sr-only"}>{message}</p>
    {start.error ? <p role="alert" className="m-0 mt-2 max-w-[22rem] text-xs text-danger">{start.error.message || "Could not export the audit log. Try again."}</p> : null}
  </div>;
}
