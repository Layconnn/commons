import { trpc } from "@/lib/trpc/api-client";

// A page's meta, breadcrumbs, the viewer's permissions and counts (knowledge
// TDD, Client). Live: page.changed and page.content refetch it (lib/live/rules.ts).
export function usePage(pageId: string) {
  return trpc.page.get.useQuery({ pageId }, { retry: false, staleTime: 15_000 });
}
