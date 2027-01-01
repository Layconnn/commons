import type { ReactNode } from "react";

import { Viaduct } from "@/components/arches";
import { wrap } from "@/components/marketing/landing";

// A page that says one thing, outside the app: an invitation, an unsubscribe
// link, no network (arch redesign FRD, FR-20). The logo on forest, the message
// in large type, and the bridge along the foot.
export const noticeTitle = "text-balance font-display text-[clamp(34px,4.4vw,60px)] leading-[1.06] tracking-[-0.03em] text-text-primary";
export const noticeText = "mt-5 max-w-[46ch] text-pretty text-[19px] leading-[1.5] text-text-primary";

export function NoticePage({ logo, children }: { logo: ReactNode; children: ReactNode }) {
  return <main className="flex min-h-dvh flex-col bg-canvas text-lg leading-[1.5] text-text-primary">
    <div className="bg-sidebar text-stone"><div className={`${wrap} flex h-20 items-center`}>{logo}</div></div>
    <div className={`${wrap} flex flex-1 flex-col justify-center py-[clamp(48px,7vw,104px)]`}><div className="max-w-[720px]">{children}</div></div>
    <div className="bg-sidebar pt-7"><Viaduct /></div>
  </main>;
}
