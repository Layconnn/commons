"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";

import { HeroArches, type Pier } from "@/components/arches";
import { wrap } from "@/components/marketing/landing";
import { motionAllowed, subscribeMotion } from "@/lib/motion";

// The landing page's bridge (arch redesign FRD, FR-16, FR-21, FR-40, FR-41).
// It is an example with a date: every reason was true on that day, and each
// one that gives way says since when. Checked on 1 January 2027 against
// devcenter.heroku.com/changelog-items/2461, the Node.js release schedule
// (github.com/nodejs/Release), redis.io/blog/redis-adopts-dual-source-available-licensing,
// hashicorp.com/blog/hashicorp-adopts-business-source-license and
// postgresql.org/about/licence.
const AS_OF = "1 November 2022";
const CHECKED = "1 January 2027";

type Reason = { id: string; text: string; until?: { date: string; say: string } };
const REASONS: Reason[] = [
  { id: "heroku", text: "Heroku has a free tier", until: { date: "28 November 2022", say: "On 28 November 2022 Heroku’s free plans ended." } },
  { id: "node", text: "Node 18 gets security fixes", until: { date: "30 April 2025", say: "On 30 April 2025 Node 18 stopped getting security fixes." } },
  { id: "redis", text: "Redis is BSD licensed", until: { date: "20 March 2024", say: "On 20 March 2024 Redis announced it was leaving the BSD license." } },
  { id: "terraform", text: "Terraform is open source", until: { date: "10 August 2023", say: "On 10 August 2023 HashiCorp moved Terraform to the Business Source License." } },
  { id: "postgres", text: "PostgreSQL is open source" },
];
const DECISIONS = ["Previews run on Heroku", "Sessions live in Redis", "Terraform runs our cache", "Terraform runs Postgres"];
const FIRST = "redis";
export const WAIT_MS = 1_500;

const INTRO = "Each arch is a decision. Each pier is a reason it rests on. Select a pier to see what happens when it gives way.";

const whatFollows = (say: string) => `${say} Every decision that rests on it needs another look.`;
// Without JavaScript there is nothing to select.
const PLAIN = whatFollows(REASONS.find((reason) => reason.id === FIRST)!.until!.say);

function statusFor(last: string | null) {
  const reason = REASONS.find((item) => item.id === last);
  if (!reason) return INTRO;
  if (!reason.until) return "PostgreSQL is still open source, so nothing moves. Select another pier.";
  return `${whatFollows(reason.until.say)} Select any pier to test it.`;
}

function piersFor(down: readonly string[]): Pier[] {
  return REASONS.map(({ id, text, until }) => until && down.includes(id)
    ? { id, text, state: "GAVE_WAY", note: `since ${until.date}` }
    : { id, text, state: "HOLDS", note: `on ${until ? AS_OF : CHECKED}` });
}

function Bridge({ down, status, onPress }: { down: readonly string[]; status: string; onPress: (id: string) => void }) {
  return <HeroArches piers={piersFor(down)} decisions={DECISIONS} onPress={onPress} status={status} statusClassName={`${wrap} pb-[22px] text-[var(--editorial-stage-muted)]`} gaveWayLabel="Time to revisit" />;
}

const nothing = () => undefined;

export function HeroBridge() {
  const ref = useRef<HTMLDivElement>(null);
  // What the visitor has done. Until they touch it, the bridge plays by itself.
  const [chosen, setChosen] = useState<{ down: string[]; last: string | null } | null>(null);
  const [fell, setFell] = useState(false);
  const still = useSyncExternalStore(subscribeMotion, () => !motionAllowed(), () => false);
  const waiting = !chosen && !fell && !still;

  // The wait starts when half of the bridge is in view and the tab is visible,
  // and starts again if either stops. It never reads the scroll position.
  useEffect(() => {
    const element = ref.current;
    if (!waiting || !element || typeof IntersectionObserver === "undefined") return;
    let inView = false;
    let timer: number | undefined;
    const update = () => {
      window.clearTimeout(timer);
      if (inView && document.visibilityState === "visible") timer = window.setTimeout(() => setFell(true), WAIT_MS);
    };
    const observer = new IntersectionObserver((entries) => {
      const now = entries[entries.length - 1]!.intersectionRatio >= 0.5;
      if (now === inView) return;
      inView = now;
      update();
    }, { threshold: [0, 0.5] });
    observer.observe(element);
    document.addEventListener("visibilitychange", update);
    return () => {
      window.clearTimeout(timer);
      observer.disconnect();
      document.removeEventListener("visibilitychange", update);
    };
  }, [waiting]);

  const now = chosen ?? (fell || still ? { down: [FIRST], last: FIRST } : { down: [], last: null });
  const press = (id: string) => {
    if (!REASONS.find((reason) => reason.id === id)?.until) return setChosen({ down: now.down, last: id });
    const wasDown = now.down.includes(id);
    setChosen({ down: wasDown ? now.down.filter((item) => item !== id) : [...now.down, id], last: wasDown ? null : id });
  };

  // MotionRoot leaves the list alone: the bridge has its own movement.
  return <div data-stagger="none">
    <p className={`${wrap} pt-[30px] font-semibold`}>Example, starting on <span className="whitespace-nowrap">{AS_OF}</span></p>
    <div ref={ref} data-hero-bridge=""><Bridge down={now.down} status={statusFor(now.last)} onPress={press} /></div>
    {/* Without JavaScript nothing can fall, so the fallen bridge is in the page instead. */}
    <noscript>
      <style>{"[data-hero-bridge]{display:none}"}</style>
      <Bridge down={[FIRST]} status={PLAIN} onPress={nothing} />
    </noscript>
  </div>;
}
