import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";

import { UseInDecision } from "@/components/premises/public/UseInDecision";
import { readPremiseNumber } from "@/lib/premises/name";
import { standing } from "@/lib/premises/register-words";
import { findPremise } from "@/server/premises/register";

export const metadata: Metadata = { title: "Use a fact in a decision | Commons", robots: { index: false } };

// The proxy asks for sign-in first and comes back here with the premise (Public
// Premises FR-7). A draft is the same 404 as a number nobody has used.
export default async function UseRoute({ searchParams }: { searchParams: Promise<{ premise?: string | string[] }> }) {
  const { premise: asked } = await searchParams;
  if (!asked) redirect("/premises");
  const number = readPremiseNumber(String(asked));
  const premise = number === null ? null : await findPremise(number);
  if (!premise) notFound();
  return <UseInDecision fact={{ number: premise.number, statement: premise.statement, answer: premise.answer, standing: standing(premise) }} />;
}
