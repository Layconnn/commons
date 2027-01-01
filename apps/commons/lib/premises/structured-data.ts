import type { PublicPremise } from "@repo/validators/premise";

import { PREMISES_LICENSE, PREMISES_NAME, premiseNumber, premisePath } from "./name";
import { premiseTitle, standing } from "./register-words";

// What search engines are told, in schema.org's words. It says what the page
// says. Not ClaimReview: that is for rating what somebody else claimed.

export const REGISTER_ABOUT = "Facts that engineering decisions rest on. Each has a number, its official source and a current answer that a person confirmed.";

const publisher = (site: string) => ({ "@type": "Organization", name: "Commons", url: site });
const license = { license: PREMISES_LICENSE.url, creditText: PREMISES_LICENSE.attribution, isAccessibleForFree: true };
const day = (date: Date) => date.toISOString().slice(0, 10);

export function registerData(site: string, latest: Date) {
  const url = `${site}/premises`;
  return { "@context": "https://schema.org", "@type": "Dataset", "@id": url, url, name: PREMISES_NAME, description: REGISTER_ABOUT, creator: publisher(site), dateModified: day(latest), ...license };
}

export function premiseData(site: string, premise: PublicPremise) {
  const url = `${site}${premisePath(premise.number)}`;
  const sources = [...new Set([premise.sourceUrl, ...premise.history.map((entry) => entry.sourceUrl)])];
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "WebPage", "@id": url, url, identifier: premiseNumber(premise.number), name: premiseTitle(premise), description: `${premise.statement}: ${standing(premise)}`,
        dateModified: day(premise.confirmedOn), publisher: publisher(site), citation: sources, isPartOf: { "@type": "Dataset", "@id": `${site}/premises`, name: PREMISES_NAME, description: REGISTER_ABOUT, url: `${site}/premises`, creator: publisher(site), ...license }, ...license,
      },
      {
        "@type": "BreadcrumbList",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: PREMISES_NAME, item: `${site}/premises` },
          { "@type": "ListItem", position: 2, name: premiseNumber(premise.number), item: url },
        ],
      },
    ],
  };
}

/** For a script element: no text in it can end the element. */
export const jsonLd = (data: unknown) => JSON.stringify(data).replaceAll("<", "\\u003c");
