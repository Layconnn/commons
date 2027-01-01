import type { Metadata } from "next";
import { notFound, permanentRedirect } from "next/navigation";
import { cache } from "react";

import { KeepCurrent } from "@/components/premises/public/KeepCurrent";
import { PremisePage } from "@/components/premises/public/PremisePage";
import { StructuredData } from "@/components/premises/public/shared";
import { premiseNumber, premisePath, readPremiseNumber } from "@/lib/premises/name";
import { premiseTitle, standing } from "@/lib/premises/register-words";
import { premiseData } from "@/lib/premises/structured-data";
import { siteUrl } from "@/lib/site-url";
import { findPremise } from "@/server/premises/register";

type Props = { params: Promise<{ number: string }> };

// A draft, a number nobody has used and a word are all the same 404, before
// anything is drawn. Another spelling of a published number goes to its address (FR-4).
const load = cache(async (spelling: string) => {
  const number = readPremiseNumber(spelling);
  const premise = number === null ? null : await findPremise(number);
  if (!premise) notFound();
  if (spelling !== premiseNumber(premise.number)) permanentRedirect(premisePath(premise.number));
  return premise;
});

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const premise = await load((await params).number);
  const title = premiseTitle(premise);
  const description = `${standing(premise)} ${premise.why}`;
  return { title: `${title} | Commons`, description, alternates: { canonical: premisePath(premise.number) }, openGraph: { type: "article", siteName: "Commons", title, description, url: premisePath(premise.number) } };
}

export default async function PremiseRoute({ params }: Props) {
  const premise = await load((await params).number);
  return <>
    <StructuredData data={premiseData(siteUrl(), premise)} />
    <PremisePage premise={premise} site={siteUrl()} />
    <KeepCurrent />
  </>;
}
