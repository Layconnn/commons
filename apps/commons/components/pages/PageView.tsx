"use client";

import { useEffect, useMemo, useState } from "react";

import type { PageMeta } from "@repo/validators/page";
import { EmptyState, ErrorState, LoadingState } from "@/components/common/StateNotice";
import { DatabaseView } from "@/components/database/DatabaseView";
import { RowProperties } from "@/components/database/RowProperties";
import { Breadcrumbs } from "@/components/pages/Breadcrumbs";
import { CollabNotices } from "@/components/pages/collab/CollabNotices";
import { Collaborators } from "@/components/pages/collab/Collaborators";
import { Backlinks } from "@/components/pages/decisions/Backlinks";
import { PageDecisions } from "@/components/pages/decisions/PageDecisions";
import { HistoryButton } from "@/components/pages/history/HistoryButton";
import { HistoryPanel } from "@/components/pages/history/HistoryPanel";
import { FromTheseNotesButton } from "@/components/pages/meeting/FromTheseNotesButton";
import { MeetingPanel } from "@/components/pages/meeting/MeetingPanel";
import { useViewerIsGuest } from "@/components/guests/GuestContext";
import { PageHeader } from "@/components/pages/PageHeader";
import { CommentsButton } from "@/components/pages/comments/CommentsButton";
import { CommentsPanel } from "@/components/pages/comments/CommentsPanel";
import { PageEditor } from "@/components/pages/editor/PageEditor";
import { PagePanelContext, type PagePanel } from "@/components/pages/SidePanel";
import { TemplateChips } from "@/components/pages/templates/TemplateChips";
import { VerifiedBadge } from "@/components/pages/verify/VerifiedBadge";
import { VerifyMenu } from "@/components/pages/verify/VerifyMenu";
import { rememberRecent } from "@/components/command/commandItems";
import { useMarkPageSeen, usePage } from "@/hooks/usePage";
import { useWorkspaceDetail } from "@/hooks/useWorkspace";
import { ERROR_COPY, pageTitleOrUntitled } from "@/lib/pages/labels";

// A page (knowledge FRD, F1 to F14; TDD, Client): the header, the body, what
// follows it, and one side panel at a time. Each region holds the rows' slot
// lists. Full content width (docs/DESIGN_SYSTEM.md): a document reads at a
// comfortable measure (about 760 px) centred in it, a database uses all of
// it, and the side panel docks on the right at 1280 px and wider (a bottom
// sheet below). Live: page.changed and page.content refetch the meta; the
// content itself arrives on the page channel inside the editor.
//
// Row 1 ships this shell; row 2 owns it after row 1 and keeps the slot lists.
// Opening a page marks its notifications and action items seen, and adds it
// to Cmd-K's recently opened places (FR-12).

function PageLayout({ workspaceId, page }: { workspaceId: string; page: PageMeta }) {
  const workspace = useWorkspaceDetail(workspaceId);
  // A guest reads the page and, when they may, comments; what leads into the
  // rest of the workspace is the members' (H7 FR-20).
  const guest = useViewerIsGuest();
  const [panel, setPanel] = useState<PagePanel | null>(null);
  const panels = useMemo(() => ({ panel, open: setPanel, close: () => setPanel(null) }), [panel]);
  const isDatabase = page.kind === "DATABASE";
  const isRow = Boolean(page.databaseId);
  const beside = !isDatabase && !guest && panel === null;
  const close = panels.close;
  // Keeps lint quiet until the slots below use them.
  void isRow;
  void close;

  return <PagePanelContext.Provider value={panels}>
    <div className="flex w-full min-w-0 max-w-none items-start gap-8 pb-10">
      <article aria-label={pageTitleOrUntitled(page.title)} className="min-w-0 flex-1">
        <div className="w-full min-w-0">
          <Breadcrumbs workspaceId={workspaceId} items={page.breadcrumbs} current={pageTitleOrUntitled(page.title)} private={page.access === "PRIVATE"} />
          <PageHeader
            page={page}
            workspaceName={workspace.data?.name}
            badges={<>
              {/* H4 slots (header badges): knowledge rows replace their own placeholder with one line. */}
              <VerifiedBadge page={page} />
              {/* /H4 slots */}
            </>}
            actions={<>
              {/* H4 slots (header actions): knowledge rows replace their own placeholder with one line. */}
              <Collaborators pageId={page.id} />{/* H4 row 9 */}
              {guest ? null : <>
                <HistoryButton page={page} onOpen={() => setPanel("history")} />
                <VerifyMenu page={page} />
                <FromTheseNotesButton page={page} onOpen={() => setPanel("meeting")} />
              </>}
              <CommentsButton page={page} />
              {/* /H4 slots */}
            </>}
          />
          {/* The words keep a reading measure; what the page links to stands beside
              them on a wide screen, and under them otherwise or with a panel open. */}
          <div className={beside ? "min-[1360px]:grid min-[1360px]:grid-cols-[minmax(0,1fr)_19rem] min-[1360px]:gap-x-12" : undefined}>
            <div className={`mt-8 min-w-0 ${isDatabase ? "" : "max-w-[47.5rem]"}`}>
              {/* H4 slots (body): knowledge rows replace their own placeholder with one line. */}
              <CollabNotices page={page} />{/* H4 row 9: limited live editing and read-only now */}
              {isRow ? <RowProperties page={page} /> : null}
              {guest ? null : <TemplateChips page={page} />}
              {isDatabase ? null : <PageEditor page={page} />}
              {isDatabase ? <DatabaseView page={page} /> : null}
              {/* /H4 slots */}
            </div>
            {guest ? null : <div className={`mt-12 flex min-w-0 flex-col gap-10 ${beside ? "min-[1360px]:mt-8 min-[1360px]:[&>section:first-child]:border-t-0 min-[1360px]:[&>section:first-child]:pt-0 min-[1360px]:border-l min-[1360px]:border-border min-[1360px]:pl-8" : isDatabase ? "" : "max-w-[47.5rem]"}`}>
              {/* H4 slots (after body): knowledge rows replace their own placeholder with one line. */}
              <PageDecisions page={page} />
              <Backlinks page={page} />
              {/* /H4 slots */}
            </div>}
          </div>
        </div>
      </article>
      {/* H4 slots (side panel): knowledge rows replace their own placeholder with one line. */}
      <CommentsPanel page={page} open={panel === "comments"} onClose={close} />
      {guest ? null : <>
        <HistoryPanel page={page} open={panel === "history"} onClose={close} />
        <MeetingPanel page={page} open={panel === "meeting"} onClose={close} />
      </>}
      {/* /H4 slots */}
    </div>
  </PagePanelContext.Provider>;
}

// The page in Cmd-K's recent places, kept only in this browser.
function useRememberOpened(workspaceId: string, page: PageMeta | undefined) {
  const id = page && !page.archivedAt ? page.id : null;
  const label = page ? `${page.icon ? `${page.icon} ` : ""}${pageTitleOrUntitled(page.title)}` : "";
  useEffect(() => {
    if (!id) return;
    try {
      rememberRecent(window.localStorage, { label, href: `/workspace/${workspaceId}/pages/${id}`, hint: "Page" });
    } catch {
      // Storage can be unavailable; recents are a convenience.
    }
  }, [workspaceId, id, label]);
}

export function PageView({ workspaceId, pageId }: { workspaceId: string; pageId: string }) {
  const page = usePage(pageId);
  const guest = useViewerIsGuest();
  const markSeen = useMarkPageSeen();
  const seen = page.data?.id;
  const { mutate: markSeenMutate } = markSeen;
  useEffect(() => { if (seen) markSeenMutate({ pageId: seen }); }, [seen, markSeenMutate]);
  const code = page.error?.data?.code;
  // Access went while the page was open (FR-57, row 9): close it, which also
  // releases its page channel.
  const lostAccess = Boolean(page.data) && (code === "NOT_FOUND" || code === "FORBIDDEN");
  useRememberOpened(workspaceId, lostAccess ? undefined : page.data);
  if (page.data && !lostAccess) return <PageLayout key={page.data.id} workspaceId={workspaceId} page={page.data} />;
  return <div className="w-full min-w-0 max-w-none py-6">
    {lostAccess && guest ? <EmptyState title="This was unshared with you." description="Ask the person who invited you if you still need it." />
      : lostAccess ? <EmptyState title="Page closed" description={ERROR_COPY.lostAccess} />
      : !page.error ? <LoadingState label="Loading page…" />
      : code === "NOT_FOUND" || code === "FORBIDDEN" ? <EmptyState title="Page not found" description={ERROR_COPY.notFound} />
        : code === "SERVICE_UNAVAILABLE" ? <EmptyState title="Pages are on their way" description="Pages, templates and databases arrive in this workspace soon." />
          : <ErrorState title="Could not load this page" description="Please try again in a moment." onRetry={() => void page.refetch()} retrying={page.isFetching} />}
  </div>;
}
