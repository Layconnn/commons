"use client";

import type { ReactNode } from "react";

import { EmptyState } from "@/components/common/StateNotice";
import { PageIntro } from "@/components/ui/PageIntro";

// The frame of an Intelligence page (H6 TDD, Client): its header, the AI
// availability slot, and the body, over the full width, with the sources beside
// it at 1280 px and wider
// (docs/DESIGN_SYSTEM.md). Until a row fills a page, the body is a calm note.
export function IntelligenceShell({ title, description, actions, availability, aside, children }: {
  title: string;
  description?: ReactNode;
  // Header actions, such as the window menu or Mark as caught up.
  actions?: ReactNode;
  // The AiAvailability notice for the page's AI part.
  availability?: ReactNode;
  // The right rail (sources) at 1280 px and wider.
  aside?: ReactNode;
  children?: ReactNode;
}) {
  return <div className="w-full min-w-0 max-w-none pb-12">
    <PageIntro eyebrow="Intelligence" title={title} actions={actions}>
      {description ? <p className="m-0 mt-3 max-w-[66ch] text-text-secondary">{description}</p> : null}
    </PageIntro>
    <div className="mt-8 flex min-w-0 flex-col gap-10 xl:flex-row xl:items-start xl:gap-12">
      <div className="min-w-0 flex-1">
        {availability}
        {children}
      </div>
      {aside ? <aside className="min-w-0 empty:hidden xl:w-80 xl:shrink-0 xl:border-l xl:border-border xl:pl-10" aria-label="Sources">{aside}</aside> : null}
    </div>
  </div>;
}

// The interim body until a row replaces it.
export function IntelligenceComingSoon({ title, description }: { title: string; description: string }) {
  return <div className="max-w-[47.5rem]"><EmptyState title={title} description={description} /></div>;
}
