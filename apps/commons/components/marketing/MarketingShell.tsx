"use client";

import { Menu, X } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";

import { LogoLink } from "@/components/brand/Logo";
import { creamButton, wrap } from "@/components/marketing/landing";
import { MotionRoot } from "@/components/marketing/MotionRoot";
import { PublicThemeControl } from "@/components/theme/PublicThemeControl";
import { navbarNext, type NavbarState } from "@/lib/motion";

// The layout every public page shares (landing pages PRD, FR-1 and FR-2; arch
// redesign FRD, FR-18): a forest navbar that runs into the page's forest hero,
// underlines the current page, slides away while you scroll down and back when
// you scroll up (landing motion FRD, FR-11 to FR-13); a footer with every page,
// which is also how a phone without JavaScript reaches them; and a short
// content fade between pages.

const GITHUB = { label: "GitHub", href: "https://github.com/Layconnn/commons" } as const;
export const MARKETING_LINKS = [
  { label: "Product", href: "/features" },
  { label: "Decisions", href: "/decisions" },
  { label: "Security", href: "/security" },
  { label: "Changelog", href: "/changelog" },
  { label: "Roadmap", href: "/roadmap" },
  GITHUB,
] as const;

// The register has a link once something is published in it (Public Premises
// TDD, "Rollout"): app/(marketing)/layout.tsx asks. Seven links need a wider
// window before they fit in a row.
type SiteLink = { label: string; href: string };
const SITE_LINKS: readonly SiteLink[] = MARKETING_LINKS;
const WITH_PREMISES: readonly SiteLink[] = MARKETING_LINKS.flatMap((link): SiteLink[] => (link.href === "/decisions" ? [link, { label: "Public Premises", href: "/premises" }] : [link]));

const FOOTER_LINKS = [
  { label: "Developers", href: "/developers" },
  { label: "About", href: "/about" },
  { label: "Terms", href: "/terms" },
  { label: "Privacy", href: "/privacy" },
  { label: "Sign in", href: "/login" },
];

const isActive = (pathname: string, href: string) => pathname === href || pathname.startsWith(`${href}/`);
// useLayoutEffect warns during server rendering; the pill only matters in the browser.
const useBrowserLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

// A line under the active link. It slides to the next one (transform and width).
function NavLinks({ pathname, links }: { pathname: string; links: readonly SiteLink[] }) {
  const listRef = useRef<HTMLUListElement>(null);
  const [pill, setPill] = useState<{ x: number; w: number } | null>(null);
  const active = links.findIndex((link) => isActive(pathname, link.href));

  useBrowserLayoutEffect(() => {
    // Measure the link's <li>: it is positioned, so the link's own offsetLeft
    // would be relative to it (always 0). Fonts change widths, so measure
    // again once they load.
    const place = () => {
      const target = active >= 0 ? listRef.current?.querySelectorAll<HTMLAnchorElement>("a")[active]?.parentElement : null;
      setPill(target ? { x: target.offsetLeft, w: target.offsetWidth } : null);
    };
    place();
    let live = true;
    document.fonts?.ready.then(() => { if (live) place(); });
    window.addEventListener("resize", place);
    return () => { live = false; window.removeEventListener("resize", place); };
  }, [active]);

  return <ul ref={listRef} className={`relative m-0 hidden list-none items-center gap-7 p-0 xl:gap-[34px] ${links === WITH_PREMISES ? "min-[1360px]:flex" : "min-[1100px]:flex"}`}>
    {pill ? <li aria-hidden="true" data-testid="nav-pill" className="mk-pill pointer-events-none absolute inset-y-0 left-0" style={{ transform: `translateX(${pill.x}px)`, width: pill.w }}>
      <span className="absolute inset-x-0 bottom-1 h-[3px] bg-stone" />
    </li> : null}
    {links.map((link) => <li key={link.href}>
      <Link href={link.href} aria-current={isActive(pathname, link.href) ? "page" : undefined} className="flex min-h-11 items-center text-base decoration-1 underline-offset-[5px] hover:underline aria-[current=page]:font-semibold aria-[current=page]:no-underline">{link.label}</Link>
    </li>)}
  </ul>;
}

function MobileMenu({ pathname, links, open, setOpen }: { pathname: string; links: readonly SiteLink[]; open: boolean; setOpen: (open: boolean | ((open: boolean) => boolean)) => void }) {
  const [closedFor, setClosedFor] = useState(pathname);
  // Close after navigating.
  if (closedFor !== pathname) { setClosedFor(pathname); setOpen(false); }
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, setOpen]);
  const row = "flex min-h-12 items-center text-lg aria-[current=page]:font-semibold aria-[current=page]:underline aria-[current=page]:underline-offset-[5px]";
  return <div className={links === WITH_PREMISES ? "min-[1360px]:hidden" : "min-[1100px]:hidden"}>
    <button type="button" aria-expanded={open} aria-controls="mk-menu" aria-label={open ? "Close menu" : "Open menu"} onClick={() => setOpen((value) => !value)}
      className="-mr-2.5 grid size-11 place-items-center rounded-sm">
      {open ? <X size={24} aria-hidden="true" /> : <Menu size={24} aria-hidden="true" />}
    </button>
    {open ? <nav id="mk-menu" aria-label="Site menu" data-lenis-prevent="" className="absolute inset-x-0 top-full max-h-[calc(100dvh-80px)] overflow-y-auto overscroll-contain border-y border-reveal bg-sidebar px-[22px] pb-6 pt-3 min-[800px]:px-[72px]">
      <ul className="m-0 list-none p-0">
        {links.map((link) => <li key={link.href}>
          <Link href={link.href} aria-current={isActive(pathname, link.href) ? "page" : undefined} className={row}>{link.label}</Link>
        </li>)}
        <li className="mt-2 border-t border-reveal pt-2"><Link href="/login" className={row}>Sign in</Link></li>
        <li className="mt-2"><Link href="/register" className={creamButton}>Start a workspace</Link></li>
      </ul>
    </nav> : null}
  </div>;
}

// Hides the navbar while scrolling down and shows it on the way back up.
// Reads the scroll position once per frame; the slide itself is CSS.
function useHideOnScroll(menuOpen: boolean) {
  const headerRef = useRef<HTMLElement>(null);
  const [state, setState] = useState<NavbarState>("shown");
  const focusInside = useRef(false);
  const menu = useRef(menuOpen);
  const previousY = useRef(0);

  useEffect(() => {
    menu.current = menuOpen;
  }, [menuOpen]);

  useEffect(() => {
    let frame = 0;
    previousY.current = window.scrollY;
    const update = () => {
      frame = 0;
      const y = window.scrollY;
      setState((current) => navbarNext(current, { y, previousY: previousY.current, menuOpen: menu.current, focusInside: focusInside.current }));
      previousY.current = y;
    };
    const onScroll = () => { if (!frame) frame = requestAnimationFrame(update); };
    const header = headerRef.current;
    const onFocusIn = () => { focusInside.current = true; setState("shown"); };
    const onFocusOut = (event: FocusEvent) => { if (!header?.contains(event.relatedTarget as Node | null)) focusInside.current = false; };
    window.addEventListener("scroll", onScroll, { passive: true });
    header?.addEventListener("focusin", onFocusIn);
    header?.addEventListener("focusout", onFocusOut);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", onScroll);
      header?.removeEventListener("focusin", onFocusIn);
      header?.removeEventListener("focusout", onFocusOut);
    };
  }, []);

  return { headerRef, hidden: state === "hidden" && !menuOpen };
}

export function MarketingShell({ children, premises = false }: { children: ReactNode; premises?: boolean }) {
  const pathname = usePathname();
  const links = premises ? WITH_PREMISES : SITE_LINKS;
  const [menuOpen, setMenuOpen] = useState(false);
  const { headerRef, hidden } = useHideOnScroll(menuOpen);
  return <div className="mk-shell relative min-h-dvh min-w-0 overflow-x-clip bg-[var(--mk-bg)] text-[var(--mk-ink)] [--mk-head:5.5rem]">
    <a href="#main-content" className="sr-only z-50 rounded bg-surface px-3 py-2 text-sm font-medium text-text-primary focus:not-sr-only focus:fixed focus:left-3 focus:top-3">Skip to content</a>
    <header ref={headerRef} data-hidden={hidden ? "true" : "false"} className="mk-navbar sticky top-0 z-30">
      <div data-testid="navbar-bar" className="relative bg-sidebar text-stone">
        <div className={`${wrap} flex h-20 items-center gap-6 min-[1100px]:gap-[30px]`}>
          <LogoLink width={36} className="mr-auto text-[1.0625rem]" />
          <nav aria-label="Site"><NavLinks pathname={pathname} links={links} /></nav>
          <Link href="/login" className="flex min-h-11 items-center whitespace-nowrap text-base underline decoration-1 underline-offset-[5px] hover:decoration-2">Sign in</Link>
          <Link href="/register" className="mk-press hidden min-h-11 items-center whitespace-nowrap rounded-sm bg-stone px-4 text-base font-semibold text-on-mint hover:bg-plaque sm:inline-flex">Start a workspace</Link>
          <MobileMenu pathname={pathname} links={links} open={menuOpen} setOpen={setMenuOpen} />
        </div>
      </div>
    </header>
    <main id="main-content" key={pathname} className="mk-page-enter relative">{children}</main>
    <MotionRoot pathname={pathname} />
    <footer className={`relative bg-sidebar text-stone mt-28 [main:has([data-closing])+&]:mt-0`}>
      <div className={`${wrap} pb-20 sm:pb-11`}>
        <div className={`flex flex-wrap items-center justify-between gap-x-10 gap-y-[18px] text-base text-[var(--editorial-stage-muted)] border-reveal pt-11 [main:has([data-closing])+footer_&]:border-t [main:has([data-closing])+footer_&]:pt-9`}>
          <p>Open source under the MIT license. Made in Lagos.</p>
          <nav aria-label="Footer">
            <ul className="m-0 flex list-none flex-wrap gap-x-7 gap-y-1 p-0">
              {[...links, ...FOOTER_LINKS].map((link) => <li key={link.href}><Link href={link.href} className="flex min-h-11 items-center underline decoration-1 underline-offset-[5px] hover:decoration-2 sm:min-h-8">{link.label}</Link></li>)}
            </ul>
          </nav>
        </div>
      </div>
    </footer>
    <PublicThemeControl />
  </div>;
}
