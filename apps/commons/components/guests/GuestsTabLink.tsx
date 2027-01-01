"use client";

import Link from "next/link";

import { useCapabilities } from "@/hooks/useCapabilities";

// A link to the Guests page for people who can invite guests (H7 FR-26):
// "Guests" on the Members page, "Guest invites" beside the invite links.
export function GuestsTabLink({ workspaceId, kind }: { workspaceId: string; kind: "guests" | "invites" }) {
  const { canOpen } = useCapabilities(workspaceId);
  if (!canOpen("guests")) return null;
  return <p className="mt-3 text-sm leading-6 text-text-secondary">
    {kind === "guests" ? "People from outside are on their own page. " : "For someone from outside, share one channel, page or decision instead. "}
    <Link href={`/workspace/${workspaceId}/settings/guests`} className="font-semibold text-brand-link hover:underline focus-visible:outline-[3px] focus-visible:outline-focus-ring">{kind === "guests" ? "Guests" : "Guest invites"}</Link>
  </p>;
}
