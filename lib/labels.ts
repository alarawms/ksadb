/**
 * Display labels + chip palette for raw ENA codes (audit item 11).
 * Unknown codes degrade gracefully: title-cased for display, neutral chip —
 * the label always carries the meaning, colour is decoration only (a11y).
 */
export const MISSING_TITLE = "Not reported by the submitter";

const PLATFORM_LABELS: Record<string, string> = {
  ILLUMINA: "Illumina", DNBSEQ: "DNBSEQ", BGISEQ: "BGIseq",
  OXFORD_NANOPORE: "Oxford Nanopore", PACBIO_SMRT: "PacBio",
  ION_TORRENT: "Ion Torrent", LS454: "454 LS", ABI_SOLID: "ABI SOLiD",
  CAPILLARY: "Sanger capillary",
};
const STRATEGY_LABELS: Record<string, string> = {
  AMPLICON: "Amplicon", WGS: "WGS", "RNA-Seq": "RNA-Seq", "RAD-Seq": "RAD-Seq",
  WGA: "WGA", "Targeted-Capture": "Targeted capture", WXS: "WXS",
  "miRNA-Seq": "miRNA-Seq", "Hi-C": "Hi-C", "FL-cDNA": "FL-cDNA",
  "RIP-Seq": "RIP-Seq", "Tn-Seq": "Tn-Seq", GBS: "GBS", "ChIP-Seq": "ChIP-Seq",
  "Synthetic-Long-Read": "Synthetic long-read", EST: "EST", SELEX: "SELEX",
  FINISHING: "Finishing", OTHER: "Other",
};
const PLATFORM_COLORS: Record<string, string> = {
  ILLUMINA: "#4f8ff7", DNBSEQ: "#38bdf8", BGISEQ: "#38bdf8",
  OXFORD_NANOPORE: "#a78bfa", PACBIO_SMRT: "#34d399", ION_TORRENT: "#fbbf24",
  LS454: "#fb923c", ABI_SOLID: "#f472b6", CAPILLARY: "#94a3b8",
};
const STRATEGY_COLORS: Record<string, string> = {
  WGS: "#22d3ee", AMPLICON: "#fbbf24", "RNA-Seq": "#a78bfa", WGA: "#34d399",
  "Targeted-Capture": "#60a5fa", WXS: "#60a5fa", "miRNA-Seq": "#c084fc",
  "Hi-C": "#f472b6", "ChIP-Seq": "#fb7185",
};

/** OXFORD_NANOPORE -> "Oxford Nanopore" (fallback for unknown codes). */
function titleCase(code: string): string {
  return code
    .split(/[_-]/)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(" ");
}

export function friendlyPlatform(code: string | null | undefined): string {
  if (!code) return "—";
  return PLATFORM_LABELS[code] ?? titleCase(code);
}
export function friendlyStrategy(code: string | null | undefined): string {
  if (!code) return "—";
  return STRATEGY_LABELS[code] ?? titleCase(code);
}
export function platformColor(code: string): string | null {
  return PLATFORM_COLORS[code] ?? null;
}
export function strategyColor(code: string): string | null {
  return STRATEGY_COLORS[code] ?? null;
}

/** True for clean binomials ("Homo sapiens", "Aspergillus niger"); false for
 *  "coral metagenome", "Virgibacillus sp. PL25", unvalidated names. */
export function isBinomial(value: string): boolean {
  return /^[A-Z][a-z]+ [a-z]+$/.test(value.trim());
}