"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { useCapabilities } from "@/hooks/useCapabilities";
import { ORGANIZATION_PAGES, type OrganizationPage } from "@/lib/enterprise/capabilities";

// Pages a later row still has to build show in development only.
export const showsUnbuilt = () => process.env.NODE_ENV === "development";

// The Organization group of workspace settings (H7 FRD, F1, FR-1): only the
// pages whose capability or owner rule the viewer meets, as plain words with
// the current one underlined, on the line under the header. On phones it
// scrolls sideways inside its own row; the page never does.
export function OrganizationNav({ workspaceId, className = "" }: { workspaceId: string; className?: string }) {
  const pathname = usePathname();
  const capabilities = useCapabilities(workspaceId);
  const pages = ORGANIZATION_PAGES.filter((page) => capabilities.canOpen(page.key) && (page.built || showsUnbuilt()));
  if (!pages.length) return null;
  const href = (page: OrganizationPage) => `/workspace/${workspaceId}/settings/${page}`;
  return <nav aria-labelledby="organization-nav-title" className={`min-w-0 ${className}`}>
    <h2 id="organization-nav-title" className="m-0 text-sm font-semibold text-text-secondary">Organization</h2>
    <ul className="m-0 mt-1 flex list-none gap-x-6 overflow-x-auto p-0 sm:flex-wrap sm:overflow-visible">
      {pages.map((page) => {
        const active = pathname === href(page.key) || pathname.startsWith(`${href(page.key)}/`);
        return <li key={page.key} className="shrink-0">
          <Link href={href(page.key)} aria-current={active ? "page" : undefined}
            className={`inline-flex min-h-11 items-center border-b-[3px] text-sm ${active
              ? "border-text-primary font-semibold text-text-primary" : "border-transparent text-text-secondary hover:border-control-border hover:text-text-primary"}`}>
            {page.label}
          </Link>
        </li>;
      })}
    </ul>
  </nav>;
}
