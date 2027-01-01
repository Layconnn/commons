import { EmptyState } from "@/components/common/StateNotice";

// A page a later H7 row builds: a note in development, nothing in production.
export function ComingSoon({ title }: { title: string }) {
  if (process.env.NODE_ENV !== "development") return null;
  return <EmptyState title="Coming soon" description={`${title} arrives with its own pull request.`} />;
}
