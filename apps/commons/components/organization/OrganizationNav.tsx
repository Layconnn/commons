"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { useCapabilities } from "@/hooks/useCapabilities";
import { ORGANIZATION_PAGES, type OrganizationPage } from "@/lib/enterprise/capabilities";

// Pages a later row still has to build show in development only.
export const showsUnbuilt = () => process.env.NODE_ENV === "development";

// The Organization group of workspace settings (H7 FRD, F1, FR-1): only the
// pages whose capability or owner rule the viewer meets. On phones it
// scrolls sideways inside its own row; the page never does.
export function OrganizationNav({ workspaceId, className = "" }: { workspaceId: string; className?: string }) {
  const pathname = usePathname();
  const capabilities = useCapabilities(workspaceId);
  const pages = ORGANIZATION_PAGES.filter((page) => capabilities.canOpen(page.key) && (page.built || showsUnbuilt()));
  if (!pages.length) return null;
  const href = (page: OrganizationPage) => `/workspace/${workspaceId}/settings/${page}`;
  return <nav aria-labelledby="organization-nav-title" className={`min-w-0 ${className}`}>
    <h2 id="organization-nav-title" className="type-canopy-label m-0">Organization</h2>
    <ul className="m-0 mt-3 flex list-none gap-1.5 overflow-x-auto p-0 pb-1 sm:flex-wrap sm:overflow-visible">
      {pages.map((page) => {
        const active = pathname === href(page.key) || pathname.startsWith(`${href(page.key)}/`);
        return <li key={page.key} className="shrink-0">
          <Link href={href(page.key)} aria-current={active ? "page" : undefined}
            className={`inline-flex min-h-9 items-center rounded-[9px] border px-3 text-[0.8125rem] font-medium transition-colors duration-150 ease-out focus-visible:outline-2 focus-visible:outline-focus-ring ${active
              ? "border-brand-link bg-callout text-text-primary" : "border-border-subtle bg-surface text-text-secondary hover:bg-surface-hover hover:text-text-primary"}`}>
            {page.label}
          </Link>
        </li>;
      })}
    </ul>
  </nav>;
}
