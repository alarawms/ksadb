import type { InstitutionAgg } from "@/lib/api";

// Shared curation-state badge for institution-context surfaces (institution
// page, preview drawer, compare page). Text-first (P3 convention): the label
// carries the meaning, colour decorates — amber/red variants keep dark theme
// legible. Vocabulary matches the institution page: curated / predicted /
// raw (the aggregate's "unmapped" state displays as "raw — shown as
// submitted").
const LABELS: Record<string, string> = {
  curated: "curated",
  predicted: "predicted",
  unmapped: "raw",
  raw: "raw",
};

const TITLES: Record<string, string> = {
  curated: "Harmonized by the curated Saudi dictionary (deterministic)",
  predicted: "Harmonized by LLM suggestion — review recommended",
  unmapped: "Not yet harmonized — shown as submitted",
  raw: "Not yet harmonized — shown as submitted",
};

export function StateBadge({ state, title }: {
  state: InstitutionAgg["state"] | (string & {});
  title?: string;
}) {
  const cls = state === "curated"
    ? "badge badge-accent"
    : state === "predicted"
      ? "badge badge-warn"
      : "badge badge-danger";
  return (
    <span className={cls} title={title ?? TITLES[state] ?? "Institution state"}>
      {LABELS[state] ?? state}
    </span>
  );
}