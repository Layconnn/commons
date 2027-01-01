import type { Metadata } from "next";
import Link from "next/link";

import { RELEASES } from "@/components/marketing/changelog";
import { creamButton, underlined, wrap } from "@/components/marketing/landing";
import { Closing, PageHero } from "@/components/marketing/PublicPage";

export const metadata: Metadata = {
  title: "Changelog | Commons",
  description: "Every Commons release to production, newest first, with what shipped.",
};

const REPO = "https://github.com/Layconnn/commons/pull";

function formatDate(date: string) {
  return new Date(`${date}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
}

// Changelog (landing pages PRD, FR-8): production releases, newest first, in
// the same rows as the story on Home.
export default function Changelog() {
  return <div className="text-lg leading-[1.5]">
    <PageHero title="What shipped, and when." phrases={["What shipped,", "and when."]}>
      <p>Every release to production, newest first. Each links to its release pull request, so you can read exactly what changed.</p>
    </PageHero>

    <ol aria-label="Releases" className={`${wrap} py-[clamp(52px,6vw,96px)]`}>
      {RELEASES.map((release, index) => <li key={release.pr} className={index === 0 ? "border-t-2 border-text-primary" : index === RELEASES.length - 1 ? "border-b-2 border-t border-b-text-primary border-t-border" : "border-t border-border"}>
        <article aria-labelledby={`release-${release.pr}`} className="grid gap-x-12 gap-y-3 py-8 min-[900px]:grid-cols-[200px_minmax(0,1fr)_minmax(0,1.4fr)]">
          <p className="font-semibold"><time dateTime={release.date}>{formatDate(release.date)}</time></p>
          <div>
            <h2 id={`release-${release.pr}`} className="text-balance font-serif text-[25px] leading-[1.3]">{release.title}</h2>
            <p className="mt-2"><a href={`${REPO}/${release.pr}`} className={`${underlined} text-[1.03125rem]`}>Release {release.pr}<span className="sr-only"> on GitHub</span></a></p>
          </div>
          <ul className="grid list-disc gap-2 pl-5 text-[1.03125rem] marker:text-[var(--mk-faint)]">
            {release.items.map((item) => <li key={item}>{item}</li>)}
          </ul>
        </article>
      </li>)}
    </ol>

    <Closing title="See where Commons goes next.">
      <Link href="/roadmap" className={creamButton}>See the roadmap</Link>
    </Closing>
  </div>;
}
