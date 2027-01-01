"use client";

import { useEffect, useLayoutEffect } from "react";

import { motionAllowed, subscribeMotion } from "@/lib/motion";

// Landing page motion (landing motion FRD; arch redesign FRD, FR-38 to FR-40).
// Sections enter as they scroll into view. Runs before paint on every public
// page: it tags the page's sections (data-reveal) and its lists and grids of
// cards (data-reveal-stagger), marks everything already on screen as in, and
// only then turns motion on (html.mk-motion), so the first screen never hides.
// Without JavaScript or with reduced motion nothing is tagged hidden.
//
// A list enters one item after another when its children are all list items or
// all cards (data-stagger-item, which Card sets), or when it says so itself
// with data-stagger. data-stagger="none" keeps a whole part of the page out.

// useLayoutEffect warns during server rendering; this only runs in the browser.
const useBrowserLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

const STAGGER_LIMIT = 6;
// How much of a part must be in view. One taller than about six screens (the
// Changelog on a phone) never shows that much, so a third of the screen does too.
const THRESHOLD = 0.15;
// When a grid's entrance has finished, its items lose the entrance's delay.
const ENTRANCE_MS = 900;

function tag(main: HTMLElement) {
  for (const section of main.querySelectorAll<HTMLElement>("section")) section.dataset.reveal = "";
  // Long-form pages (Terms, Privacy) have no sections: their text enters as one block.
  if (!main.querySelector("section")) for (const block of main.children) (block as HTMLElement).dataset.reveal = "";
  for (const list of main.querySelectorAll<HTMLElement>("ul, ol, div, [data-stagger]")) {
    const items = [...list.children] as HTMLElement[];
    const enters = list.hasAttribute("data-stagger") || (items.length >= 2 && items.every((item) => item.tagName === "LI" || item.hasAttribute("data-stagger-item")));
    if (!enters || list.closest('[data-reveal-stagger], [data-stagger="none"]')) continue;
    list.dataset.revealStagger = "";
    items.forEach((item, index) => item.style.setProperty("--i", String(Math.min(index, STAGGER_LIMIT - 1))));
  }
}

function inView(element: Element) {
  const box = element.getBoundingClientRect();
  return box.top < innerHeight && box.bottom > 0;
}

export function MotionRoot({ pathname }: { pathname: string }) {
  useBrowserLayoutEffect(() => {
    const root = document.documentElement;
    const main = document.getElementById("main-content");
    if (!main) return;
    let observer: IntersectionObserver | null = null;
    const targets = () => main.querySelectorAll<HTMLElement>("[data-reveal], [data-reveal-stagger]");
    const timers = new Set<number>();
    const show = (element: Element) => {
      element.classList.add("is-in");
      observer?.unobserve(element);
      const timer = window.setTimeout(() => element.classList.add("is-done"), ENTRANCE_MS);
      timers.add(timer);
    };

    const start = () => {
      if (observer || !motionAllowed() || typeof IntersectionObserver === "undefined") return;
      tag(main);
      for (const element of targets()) if (inView(element)) element.classList.add("is-in", "is-done");
      root.classList.add("mk-motion");
      observer = new IntersectionObserver((entries) => {
        for (const entry of entries) if (entry.intersectionRatio >= THRESHOLD || entry.intersectionRect.height >= innerHeight * 0.3) show(entry.target);
      }, { threshold: [0, 0.02, 0.05, THRESHOLD] });
      for (const element of targets()) if (!element.classList.contains("is-in")) observer.observe(element);
    };
    const stop = () => {
      observer?.disconnect();
      observer = null;
      root.classList.remove("mk-motion");
    };

    // Anything reached by the keyboard or a link shows at once (FRD, F1.6).
    const reveal = (element: Element | null) => {
      for (let node = element; node && node !== main; node = node.parentElement) {
        if (node.matches("[data-reveal], [data-reveal-stagger]")) show(node);
      }
    };
    const onFocus = (event: FocusEvent) => reveal(event.target as Element);
    const onHash = () => reveal(location.hash ? document.getElementById(decodeURIComponent(location.hash.slice(1))) : null);

    start();
    onHash();
    main.addEventListener("focusin", onFocus);
    window.addEventListener("hashchange", onHash);
    const unsubscribe = subscribeMotion(() => (motionAllowed() ? start() : stop()));
    return () => {
      main.removeEventListener("focusin", onFocus);
      window.removeEventListener("hashchange", onHash);
      for (const timer of timers) clearTimeout(timer);
      unsubscribe();
      stop();
    };
  }, [pathname]);

  return null;
}
