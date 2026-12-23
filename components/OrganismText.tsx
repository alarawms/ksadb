import Link from "next/link";

import { MISSING_TITLE, isBinomial } from "@/lib/labels";

/**
 * Organism cell (audit item 11): binomials are italicised and link to the
 * organism-filtered search (internal taxonomy browse); other names render
 * plainly. Null keeps the shared missing-value affordance.
 */
export function OrganismText({ value }: { value: string | null | undefined }) {
  if (!value) return <span title={MISSING_TITLE}>—</span>;
  const inner = isBinomial(value) ? <em>{value}</em> : value;
  return (
    <Link href={`/search?organism=${encodeURIComponent(value)}`}
      className="hover:underline" title={`Show runs of ${value}`}>
      {inner}
    </Link>
  );
}