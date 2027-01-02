"use client";

import { useParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

import { CreateDiscussionForm } from "@/components/discussion/CreateDiscussionForm";
import { recordHeading } from "@/components/decision/recordStyles";
import { DiscussionList } from "@/components/discussion/DiscussionList";
import { SavedViewNotice } from "@/components/saved-views/SavedViewNotice";
import { SaveViewButton } from "@/components/saved-views/SaveViewButton";
import { TopBarActions } from "@/components/shell/TopBarActions";
import { Button } from "@/components/ui/Button";
import { useCapabilities } from "@/hooks/useCapabilities";
import { useDiscussionList } from "@/hooks/useDiscussion";
import { useWorkspaceDetail } from "@/hooks/useWorkspace";

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

export default function DiscussionListPage() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  const workspace = useWorkspaceDetail(workspaceId);
  const discussions = useDiscussionList(workspaceId);
  // Who may start discussions is the workspace's policy (H7 FR-17, FR-19).
  const mayStart = !useCapabilities(workspaceId).denies("CREATE_DISCUSSION");
  const [composerOpen, setComposerOpen] = useState(false);
  // ?title= fills the new discussion's title (Ask's "Ask the team", H6 FR-29).
  const [initialTitle, setInitialTitle] = useState("");
  const createButtonRef = useRef<HTMLButtonElement>(null);
  const accessDenied = [discussions.error?.data?.code, workspace.error?.data?.code]
    .some((code) => code === "FORBIDDEN" || code === "UNAUTHORIZED");

  const openComposer = useCallback(() => {
    setComposerOpen(true);
    window.history.replaceState(null, "", "#new-discussion");
    requestAnimationFrame(() => {
      const composer = document.getElementById("new-discussion");
      composer?.scrollIntoView?.({ block: "start" });
      composer?.querySelector<HTMLElement>("#discussion-title")?.focus();
    });
  }, []);

  const closeComposer = () => {
    setComposerOpen(false);
    if (window.location.hash === "#new-discussion") {
      window.history.replaceState(null, "", window.location.pathname + window.location.search);
    }
    requestAnimationFrame(() => createButtonRef.current?.focus());
  };

  useEffect(() => {
    const openFromHash = () => {
      if (window.location.hash === "#new-discussion") setComposerOpen(true);
    };
    const title = new URLSearchParams(window.location.search).get("title")?.replace(/\s+/g, " ").trim().slice(0, 120);
    // Read once after the page loads; the address isn't known while rendering on the server.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (title) setInitialTitle(title);
    openFromHash();
    window.addEventListener("hashchange", openFromHash);
    return () => window.removeEventListener("hashchange", openFromHash);
  }, []);

  const items = discussions.data?.pages.flatMap((page) => page.items) ?? [];
  const decided = items.filter((item) => item.decision?.status === "DECIDED").length;
  const proposals = items.filter((item) => item.decision?.status === "PROPOSED").length;
  const workspaceName = accessDenied ? "Workspace" : workspace.data?.name ?? "Workspace";

  return (
    <div className="min-w-0">
      {!accessDenied ? (
        <TopBarActions>
          <SaveViewButton workspaceId={workspaceId} page="DISCUSSIONS" />
          {mayStart || composerOpen ? <Button
            ref={createButtonRef}
            variant={composerOpen ? "secondary" : "primary"}
            aria-expanded={composerOpen}
            aria-controls="new-discussion"
            onClick={composerOpen ? closeComposer : openComposer}
          >
            {composerOpen ? "Close composer" : "New discussion"}
          </Button> : null}
        </TopBarActions>
      ) : null}

      <header className="canopy-rise">
        <h1 className="type-canopy-title m-0 text-[2.125rem] wrap-anywhere min-[801px]:text-[2.875rem]">Discussions</h1>
        <p className="mt-3 flex flex-wrap gap-x-1.5 text-[1.0625rem] text-text-secondary">{discussions.data && !accessDenied ? <>
          <span>{workspaceName}</span>
          <span aria-hidden="true">·</span><span>{plural(items.length, "discussion")}{discussions.hasNextPage ? "+" : ""}</span>
          {proposals ? <><span aria-hidden="true">·</span><span>{plural(proposals, "open proposal")}</span></> : null}
          {decided ? <><span aria-hidden="true">·</span><span>{decided} decided</span></> : null}
        </> : <span>Questions, decisions and updates stay together so everyone can return to the conversation.</span>}</p>
      </header>

      {!accessDenied ? <SavedViewNotice workspaceId={workspaceId} className="mt-5" /> : null}

      <section id="new-discussion" aria-label="New discussion" className="scroll-mt-24">
        {!accessDenied ? (
          <div hidden={!composerOpen} className="canopy-rise mt-[34px] rounded-sm border border-control-border bg-surface p-5 sm:p-7">
            <h2 className={recordHeading}>Start a discussion</h2>
            <p className="mt-1.5 max-w-[66ch] text-text-secondary">Give your question or update a clear title and enough context for a useful reply.</p>
            <div className="mt-5">
              <CreateDiscussionForm key={`${workspaceId}:${initialTitle}`} workspaceId={workspaceId} onCancel={closeComposer} open={composerOpen} initialTitle={initialTitle} />
            </div>
          </div>
        ) : null}
      </section>

      <section aria-labelledby="all-discussions-heading" className="pt-[34px]">
        <h2 id="all-discussions-heading" className="type-card-title m-0 mb-3">All discussions, newest first</h2>
        <DiscussionList workspaceId={workspaceId} query={discussions} onCreate={mayStart ? openComposer : undefined} accessDenied={accessDenied} />
      </section>
    </div>
  );
}
