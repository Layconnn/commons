"use client";

import { Suspense, type ReactNode } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";

import { parseFilters, serializeFilters } from "@/lib/decision-filters";
import { trpc } from "@/lib/trpc/api-client";

// Where you are, in the top bar (arch redesign FRD, FR-24): the workspace, then
// its section. Inside a section its name leads back to the list; from a
// decision, to the list with the filters it had.
const PAGES: [path: string, label: string][] = [
  ["/search", "Search"], ["/saved", "Saved"], ["/settings", "Settings"], ["/premises", "Public Premises"],
  ["/scheduled", "Scheduled"], ["/action-items", "My action items"], ["/my-tasks", "My tasks"], ["/why", "Why is this here?"],
];
// A page's own breadcrumb starts at Pages, so the top bar names it on the list only.
const SECTIONS: Record<string, string> = {
  discussions: "Discussions", decisions: "Decisions", projects: "Projects", tasks: "Tasks", cycles: "Cycles",
  automations: "Automations", ask: "Ask", "catch-up": "Catch me up", members: "Members", teams: "Teams",
  settings: "Settings", channels: "Channels", pages: "Pages",
};

export function pageName(pathname: string) {
  if (pathname === "/workspace") return "Home";
  return PAGES.find(([path]) => pathname.startsWith(path))?.[1] ?? "Overview";
}

const crumb = "underline decoration-1 underline-offset-4 hover:decoration-2 hover:text-text-primary";

function DecisionsCrumb({ href }: { href: string }) {
  const filters = serializeFilters(parseFilters(useSearchParams()).filters);
  return <Link href={filters ? `${href}?${filters}` : href} className={crumb}>Decisions</Link>;
}

// A conversation's section: Channels has a list to go back to; direct messages
// live in the side menu only. The page asks for the conversation; this reads
// the same answer and never asks itself.
function ConversationCrumb({ workspaceId, conversationId }: { workspaceId: string; conversationId: string }) {
  const draft = conversationId === "new";
  const kind = trpc.conversation.get.useQuery({ workspaceId, conversationId }, { enabled: false }).data?.kind;
  if (!kind && !draft) return null;
  const channel = kind === "PUBLIC_CHANNEL" || kind === "PRIVATE_CHANNEL";
  return <span><span aria-hidden="true"> / </span>{channel ? <Link href={`/workspace/${workspaceId}/channels`} className={crumb}>Channels</Link> : "Direct messages"}</span>;
}

export function ShellBreadcrumb({ pathname, workspaceId, workspaceName, guest, held = false }: {
  pathname: string;
  /** Only a workspace the viewer can open. */
  workspaceId?: string;
  workspaceName: string;
  guest: boolean;
  /** The workspace waits for the viewer's two-step sign-in (H7 FR-82): only its name is known. */
  held?: boolean;
}) {
  const [segment = "", ...deeper] = pathname.split("/").filter(Boolean).slice(2);
  const here = (label: string) => <span aria-current="page">{label}</span>;
  const trail: [key: string, item: ReactNode][] = [];
  // The underline goes on the box that cuts a long name: it does not reach into one.
  const cut = "inline-block max-w-56 truncate align-bottom";

  if (!workspaceId) {
    const name = held ? workspaceName : pageName(pathname);
    if (name !== "Home") trail.push(["home", <Link key="home" href="/workspace" className={crumb}>Home</Link>]);
    trail.push(["page", held ? <span aria-current="page" className={cut}>{name}</span> : here(name)]);
  } else {
    const home = `/workspace/${workspaceId}`;
    const section = guest ? undefined : SECTIONS[segment];
    trail.push(["workspace", segment ? <Link href={home} className={`${crumb} ${cut}`}>{workspaceName}</Link> : <span aria-current="page" className={cut}>{workspaceName}</span>]);
    if (guest) trail.push(["shared", segment === "shared" ? here("Shared with you") : <Link href={`${home}/shared`} className={crumb}>Shared with you</Link>]);
    else if (section && !deeper.length) trail.push(["section", here(section)]);
    else if (segment === "decisions") trail.push(["section", <Suspense key="section" fallback={<Link href={`${home}/decisions`} className={crumb}>Decisions</Link>}><DecisionsCrumb href={`${home}/decisions`} /></Suspense>]);
    else if (section && segment !== "pages") trail.push(["section", <Link key="section" href={`${home}/${segment}`} className={crumb}>{section}</Link>]);
  }

  return <nav aria-label="Breadcrumb" className="min-w-0 text-[0.9375rem] leading-normal text-text-secondary">
    {trail.map(([key, item], index) => <span key={key}>{index ? <span aria-hidden="true"> / </span> : null}{item}</span>)}
    {workspaceId && !guest && segment === "c" && deeper[0] ? <ConversationCrumb workspaceId={workspaceId} conversationId={deeper[0]} /> : null}
  </nav>;
}
