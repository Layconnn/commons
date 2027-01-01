import type { ReactNode } from "react";
import Link from "next/link";

import { Viaduct } from "@/components/arches";
import { LogoLink } from "@/components/brand/Logo";
import { TextReveal } from "@/components/marketing/TextReveal";

// The sign-in and sign-up pages (arch redesign FRD, FR-20): the form on paper,
// and beside it, where there is room, a discussion on forest over the bridge.

const Avatar = ({ children }: { children: string }) => <span className="grid size-9 shrink-0 place-items-center rounded-full bg-mint text-[0.8125rem] font-semibold text-on-mint">{children}</span>;

function Post({ initials, name, note, children }: { initials: string; name: string; note?: string; children: ReactNode }) {
  return <div className="flex gap-3.5">
    <Avatar>{initials}</Avatar>
    <div className="min-w-0">
      <p><strong className="font-semibold">{name}</strong>{note ? ` ${note}` : null}</p>
      <p className="mt-0.5 text-pretty">{children}</p>
    </div>
  </div>;
}

export function AuthLayout({
  variant,
  eyebrow,
  title,
  description,
  children,
  footer,
}: {
  variant: "login" | "register";
  eyebrow: string;
  title: string;
  description: string;
  children: ReactNode;
  footer: ReactNode;
}) {
  const registering = variant === "register";

  return (
    <main className="grid min-h-dvh grid-rows-[auto_1fr] bg-canvas text-[1.0625rem] leading-[1.5] text-text-primary lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] lg:grid-rows-1">
      <section className="contents lg:flex lg:min-h-dvh lg:min-w-0 lg:flex-col">
        <div className="flex h-20 items-center bg-sidebar px-[22px] text-stone min-[800px]:px-[72px] lg:bg-transparent lg:px-12 lg:text-text-primary xl:px-[72px]">
          <LogoLink width={36} />
        </div>
        <div className="flex min-w-0 flex-col px-[22px] pb-10 min-[800px]:px-[72px] lg:flex-1 lg:pb-5 lg:px-12 xl:px-[72px]">
          <div className="mx-auto flex w-full max-w-[460px] flex-1 flex-col justify-center py-12 lg:mx-0 lg:py-5">
            <p className="text-base font-semibold text-text-secondary">{eyebrow}</p>
            <TextReveal
              as="h1"
              text={title}
              variant="quiet"
              className="mt-2.5 text-balance font-display text-[clamp(36px,3.4vw,50px)] leading-[1.06] tracking-[-0.03em]"
            />
            <p className="mt-4 max-w-[42ch] text-pretty text-lg">{description}</p>
            <div className="mt-8 border-t-2 border-text-primary pt-8">{children}</div>
            <div className="mt-8 border-t border-border pt-5">{footer}</div>
          </div>
          <nav aria-label="Legal" className="mx-auto w-full max-w-[460px] lg:mx-0 lg:max-w-none">
            <ul className="flex flex-wrap gap-x-6 text-base text-text-secondary">
              {[["Terms", "/terms"], ["Privacy", "/privacy"], ["About", "/about"]].map(([name, href]) => <li key={href}><Link href={href!} className="flex min-h-11 items-center underline decoration-1 underline-offset-[5px] hover:decoration-2">{name}</Link></li>)}
            </ul>
          </nav>
        </div>
      </section>

      <aside aria-hidden="true" className="relative hidden min-w-0 flex-col overflow-hidden bg-sidebar text-stone lg:flex">
        <div className="mx-auto flex w-full max-w-[680px] flex-1 flex-col justify-center px-12 pb-8 pt-10">
          <h2 className="text-balance font-display text-[clamp(38px,3.9vw,64px)] leading-[1.04] tracking-[-0.03em]">
            {registering ? "Start a workspace. Start a conversation." : "Keep the question. Keep the context."}
          </h2>
          <p className="mt-5 max-w-[46ch] text-pretty text-lg">
            {registering
              ? "Bring contributors and the first important questions into one shared place."
              : "Give project conversations a home where every reply adds to the story."}
          </p>

          <div className="mt-9 rounded-sm bg-plaque px-7 py-6 text-base text-on-mint">
            {registering ? <>
              <p className="font-semibold">Open Atlas</p>
              <p className="mt-0.5">A shared home for a project and its contributors.</p>
              <div className="mt-5 border-t border-on-mint pt-5">
                <p className="font-semibold">First discussion</p>
                <h3 className="mb-4 mt-1 text-balance font-serif text-[25px] leading-[1.3]">Where should new contributors begin?</h3>
                <Post initials="MC" name="Maya Chen" note="started this conversation">Let&apos;s make the first steps clear and keep the answers here as the project grows.</Post>
              </div>
            </> : <>
              <p className="font-semibold">Discussion in Open Atlas</p>
              <h3 className="mb-4 mt-1 text-balance font-serif text-[25px] leading-[1.3]">How should first-time setup work?</h3>
              <Post initials="MC" name="Maya Chen" note="started this conversation">New contributors lose context between the README and their first local run. Could we make the initial path easier to follow?</Post>
              <div className="mt-5 grid gap-4 border-t border-on-mint pt-4">
                <p className="font-semibold">2 replies</p>
                <Post initials="LR" name="Lina Rahman">A quick-start beside the first command would help.</Post>
                <div className="border-l border-on-mint pl-5"><Post initials="SK" name="Sam Kim"><span className="font-semibold">@maya</span> I can draft that flow for review.</Post></div>
              </div>
            </>}
          </div>
          <p className="mt-3 text-[0.9375rem] text-[var(--editorial-stage-muted)]">An example. The names and the discussion are invented.</p>
        </div>
        <Viaduct className="[@media(max-height:820px)]:hidden" />
      </aside>
    </main>
  );
}
