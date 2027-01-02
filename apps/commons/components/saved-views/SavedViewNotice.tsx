"use client";

import { Info, X } from "lucide-react";
import { Suspense } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

import { useSavedViews } from "@/hooks/useSavedViews";
import { SAVED_VIEW_PARAM } from "@/lib/decision-filters";

import { droppedPhrase } from "./savedViewsUI";

// The notice on a page opened from a saved view whose filters no longer all
// apply (signature depth FRD, FR-38): the view opened without them, and says
// which. The sidebar adds `view=<id>` to such a view's address.
function SavedViewNoticeInner({ workspaceId, className = "" }: { workspaceId: string; className?: string }) {
  const searchParams = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  const viewId = searchParams?.get(SAVED_VIEW_PARAM) ?? null;
  const views = useSavedViews(viewId ? workspaceId : undefined);
  const view = viewId ? views.data?.views.find((item) => item.id === viewId) : undefined;
  if (!view || !view.dropped.length) return null;

  const dismiss = () => {
    const params = new URLSearchParams(searchParams?.toString() ?? "");
    params.delete(SAVED_VIEW_PARAM);
    const search = params.toString();
    router.replace(search ? `${pathname}?${search}` : pathname, { scroll: false });
  };

  return <div role="status" className={`flex items-start gap-2.5 rounded-sm border border-attention/40 bg-attention-soft px-3.5 py-2.5 text-sm text-text-primary ${className}`}>
    <Info size={16} aria-hidden="true" className="mt-0.5 shrink-0 text-attention-text" />
    <p className="m-0 min-w-0 flex-1">
      <span className="font-medium">&ldquo;{view.name}&rdquo;</span> opened without {droppedPhrase(view.dropped)}: it named a member who has left or a value that no longer exists.
    </p>
    <button type="button" onClick={dismiss} aria-label="Dismiss notice" className="grid size-8 shrink-0 place-items-center rounded-sm text-text-secondary pointer-coarse:size-11 hover:bg-surface-hover hover:text-text-primary focus-visible:outline-2 focus-visible:outline-focus-ring">
      <X size={15} aria-hidden="true" />
    </button>
  </div>;
}

// useSearchParams needs a Suspense boundary on statically rendered pages.
export function SavedViewNotice(props: Parameters<typeof SavedViewNoticeInner>[0]) {
  return <Suspense fallback={null}><SavedViewNoticeInner {...props} /></Suspense>;
}
