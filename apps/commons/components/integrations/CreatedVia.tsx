import { viaSuffix, type ViaKind } from "@/lib/enterprise/audit-labels";

// "via API" beside an author whose decision, discussion or reply came from
// outside the app (H7 FR-39). Nothing for what was written in Commons.
export function CreatedVia({ via }: { via: ViaKind | null | undefined }) {
  const text = viaSuffix(via);
  return text ? <span className="text-text-muted">{text}</span> : null;
}
