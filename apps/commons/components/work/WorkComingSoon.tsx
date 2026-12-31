"use client";

import type { ReactNode } from "react";

import { EmptyState } from "@/components/common/StateNotice";
import { PageIntro } from "@/components/ui/PageIntro";

// The interim body of a work route (work TDD, Client): the page's header and
// a calm note until the row that owns the route replaces it. Full content
// width, as every dashboard page (docs/DESIGN_SYSTEM.md).
export function WorkComingSoon({ eyebrow, title, note, description, children }: {
  eyebrow?: ReactNode;
  title: string;
  // The note's heading; "<title> are on their way" by default.
  note?: string;
  description: string;
  children?: ReactNode;
}) {
  return <div className="w-full min-w-0 max-w-none pb-12">
    <PageIntro eyebrow={eyebrow} title={title} />
    <div className="mt-6 max-w-[48rem]">
      <EmptyState title={note ?? `${title} are on their way`} description={description} />
      {children}
    </div>
  </div>;
}
