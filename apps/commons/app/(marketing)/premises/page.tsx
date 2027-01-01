import type { Metadata } from "next";

import { KeepCurrent } from "@/components/premises/public/KeepCurrent";
import { RegisterPage } from "@/components/premises/public/RegisterPage";
import { StructuredData } from "@/components/premises/public/shared";
import { PREMISES_NAME, readPremiseNumber } from "@/lib/premises/name";
import { readAnswer } from "@/lib/premises/register-words";
import { REGISTER_ABOUT, registerData } from "@/lib/premises/structured-data";
import { siteUrl } from "@/lib/site-url";
import { premisesLive, publishedPremises, searchPremises } from "@/server/premises/register";

const PAGE = 50;

export async function generateMetadata(): Promise<Metadata> {
  return {
    title: `${PREMISES_NAME} | Commons`,
    description: REGISTER_ABOUT,
    // One address for every search and filter.
    alternates: { canonical: "/premises" },
    // Nothing to find yet.
    ...((await premisesLive()) ? {} : { robots: { index: false } }),
  };
}

const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

export default async function PremisesRoute({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const view = { query: (one(params.q) ?? "").trim().slice(0, 100), answer: readAnswer(one(params.answer)), after: readPremiseNumber(one(params.after) ?? "") ?? undefined };
  const [published, page] = await Promise.all([publishedPremises(), searchPremises({ query: view.query, answer: view.answer, cursor: view.after, take: PAGE })]);
  const latest = published.reduce<Date | null>((last, fact) => (last && last > fact.confirmedOn ? last : fact.confirmedOn), null);
  return <>
    {latest ? <StructuredData data={registerData(siteUrl(), latest)} /> : null}
    <RegisterPage page={page} total={published.length} onlyGone={published.every((fact) => fact.answer === "NO_LONGER")} view={view} />
    <KeepCurrent />
  </>;
}
