import { Markdown } from "@/components/common/Markdown";
import { fieldsForType, requiredTemplateKey, templateValues } from "@/lib/decision-templates";
import { readMatrix } from "@/lib/options-matrix";
import { OptionsMatrixView } from "./OptionsMatrix";
import { prose, recordHeading } from "./recordStyles";

// Why a decision was taken, what was turned down and what follows (arch
// redesign FRD, FR-27), from its type's template fields (signature depth FRD,
// FR-13, FR-14) and its options matrix. Empty fields are left out, except the
// one the type needs before finalization.

type WhyRecord = Parameters<typeof templateValues>[0] & { status: "PROPOSED" | "DECIDED" | "SUPERSEDED" };

function Value({ text }: { text: string | undefined }) {
  return <div className={`mt-2.5 ${prose}`}>{text ? <Markdown text={text} /> : <span className="text-text-secondary">Not recorded yet.</span>}</div>;
}

export function DecisionWhy({ record }: { record: WhyRecord }) {
  const values = templateValues(record);
  const required = record.type === "GENERAL" ? "rationale" : requiredTemplateKey(record.type);
  const items = fieldsForType(record.type).filter((item) => item.key !== "alternatives" && item.key !== "followUp" && (values[item.key] || item.key === required));
  if (!items.length) return null;
  return <section aria-labelledby="why-heading" className="min-w-0">
    <h2 id="why-heading" className={recordHeading}>{record.status === "PROPOSED" ? "Why" : "Why we chose it"}</h2>
    {/* "Why" is the heading already, so a lone rationale needs no name. */}
    {items.length === 1 && items[0]!.key === "rationale" ? <Value text={values.rationale} /> : <div className="mt-4 flex flex-col gap-5">
      {items.map((item) => <div key={item.key} className="min-w-0">
        <h3 className="type-canopy-label m-0">{item.label}</h3>
        <Value text={values[item.key]} />
      </div>)}
    </div>}
  </section>;
}

export function DecisionAlternatives({ record }: { record: WhyRecord & { optionsMatrix?: unknown } }) {
  const alternatives = templateValues(record).alternatives;
  if (!alternatives && !readMatrix(record.optionsMatrix)) return null;
  return <section aria-labelledby="alternatives-heading" className="min-w-0">
    <h2 id="alternatives-heading" className={recordHeading}>{record.status === "PROPOSED" ? "What else was considered" : "What we turned down"}</h2>
    {alternatives ? <Value text={alternatives} /> : null}
    <OptionsMatrixView value={record.optionsMatrix} />
  </section>;
}

export function DecisionFollowUpText({ record }: { record: WhyRecord }) {
  const text = templateValues(record).followUp;
  const label = fieldsForType(record.type).find((item) => item.key === "followUp")?.label;
  if (!text) return null;
  return <section aria-labelledby="follow-up-text-heading" className="min-w-0">
    <h2 id="follow-up-text-heading" className={recordHeading}>{label}</h2>
    <Value text={text} />
  </section>;
}
