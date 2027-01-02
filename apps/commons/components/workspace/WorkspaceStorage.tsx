"use client";

import { ArrowUpRight, FileText } from "lucide-react";
import Link from "next/link";

import { ErrorState, LoadingState } from "@/components/common/StateNotice";
import { DataTable, RowTitle } from "@/components/ui/DataTable";
import { formatBytes } from "@/hooks/useAttachments";
import { trpc } from "@/lib/trpc/api-client";
import { STORAGE_WARNING_SHARE } from "@repo/validators/files";

// Storage use (workspace settings PRD, FR-3 to FR-5): what counts against the
// workspace's 1 GB, by kind of file, and the largest files.

const SWATCH: Record<string, string> = {
  images: "bg-brand-action",
  pdfs: "bg-attention",
  documents: "bg-info",
  other: "bg-text-muted",
};
const PLACE = { discussion: "Discussion", reply: "Reply in", decision: "Decision" } as const;
const card = "border-t border-border pt-4";
const dateOf = (value: Date | string) => new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric" }).format(new Date(value));
const gb = (bytes: number) => `${Math.round(bytes / (1024 * 1024 * 1024))} GB`;

export function WorkspaceStorage({ workspaceId }: { workspaceId: string }) {
  const usage = trpc.attachment.storageUsage.useQuery({ workspaceId });
  if (!usage.data) {
    return usage.error
      ? <ErrorState title="Could not load storage use" description="Please try again in a moment." onRetry={() => void usage.refetch()} retrying={usage.isFetching} />
      : <LoadingState label="Loading storage use…" />;
  }
  const { usedBytes, limitBytes, kinds, largest } = usage.data;
  const share = usedBytes / limitBytes;
  const percent = usedBytes === 0 ? 0 : Math.max(1, Math.round(share * 100));
  const left = Math.max(0, limitBytes - usedBytes);

  return <div className="space-y-7">
    <div className={card}>
      <p className="m-0 flex flex-wrap items-baseline justify-between gap-2">
        <span className="text-[1.0625rem] font-semibold text-text-primary tabular-nums">{formatBytes(usedBytes)} <span className="font-normal text-text-muted">of {gb(limitBytes)} used</span></span>
        <span className="text-sm text-text-muted tabular-nums">{percent}%</span>
      </p>
      <div role="img" aria-label={`${formatBytes(usedBytes)} of ${gb(limitBytes)} used: ${kinds.filter((k) => k.bytes).map((k) => `${k.label} ${formatBytes(k.bytes)}`).join(", ") || "no files yet"}`}
        className="mt-3 flex h-3 w-full overflow-hidden rounded-sm bg-surface-active">
        {kinds.filter((k) => k.bytes > 0).map((k) => <span key={k.kind} className={`${SWATCH[k.kind]} h-full`} style={{ width: `${Math.max(0.6, (k.bytes / limitBytes) * 100)}%` }} />)}
      </div>
      <ul aria-label="Storage by kind of file" className="m-0 mt-4 grid list-none gap-x-6 gap-y-2 p-0 sm:grid-cols-2">
        {kinds.map((k) => <li key={k.kind} className="flex min-w-0 items-center gap-2.5 text-sm">
          <span aria-hidden="true" className={`size-2.5 shrink-0 rounded-full ${SWATCH[k.kind]}`} />
          <span className="min-w-0 flex-1 text-text-primary">{k.label}</span>
          <span className="text-text-muted tabular-nums">{formatBytes(k.bytes)} · {k.count} {k.count === 1 ? "file" : "files"}</span>
        </li>)}
      </ul>
      {share >= STORAGE_WARNING_SHARE ? <p role="status" className="m-0 mt-4 border-l-[3px] border-attention bg-surface-subtle px-3 py-2 text-sm text-text-primary">
        {formatBytes(left)} left. When it runs out, new files can&rsquo;t be attached; removing files from posts frees space.
      </p> : null}
    </div>

    <div className={card}>
      <h3 className="m-0 font-serif text-lg leading-snug text-text-primary">Largest files</h3>
      {largest.length ? <div className="mt-3"><DataTable
        label="Largest files"
        rows={largest}
        rowKey={(file) => file.id}
        rowName={(file) => file.fileName}
        columns={[
          { key: "file", header: "File", cell: (file) => <RowTitle icon={<FileText size={17} aria-hidden="true" />}>{file.fileName}</RowTitle> },
          { key: "size", header: "Size", width: "w-24", cell: (file) => formatBytes(file.size) },
          { key: "place", header: "Attached to", width: "w-56", from: "md", cell: (file) => file.place ? <>{PLACE[file.place.kind]} <Link href={file.place.href} className="text-brand-link underline underline-offset-2 hover:decoration-2">{file.place.title}</Link></> : null },
          { key: "by", header: "Added by", width: "w-32", from: "lg", cell: (file) => file.uploader },
          { key: "date", header: "Added", width: "w-32", from: "lg", cell: (file) => dateOf(file.uploadedAt) },
        ]}
        button={(file) => file.place ? { key: "open", label: `Open ${file.place.kind}`, icon: ArrowUpRight, href: file.place.href } : null}
      /></div> : <p className="m-0 mt-2 text-sm text-text-muted">No files yet. Files attached to discussions, replies and decisions count here.</p>}
    </div>
  </div>;
}
