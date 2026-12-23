/**
 * Curated "start here" packs (audit item 14).
 *
 * Each pack is a pre-built /search URL carrying one theme's filters — one
 * click applies the filter set, no new endpoints and no quota cost (the
 * search page already owns these paths). Counts are approximate and
 * frozen at authoring time (facet data, 2026-12-23); the nightly sync
 * drifts them, so they carry an ≈. Blurbs describe what the slice
 * contains — never clinical claims.
 */

export interface StartHerePack {
  id: string;
  icon: string;
  title: string;
  blurb: string;
  href: string;
  approx: string;
}

export const START_HERE_PACKS: StartHerePack[] = [
  {
    id: "coral-reef",
    icon: "🪸",
    title: "Coral reef monitoring",
    blurb: "Red Sea coral holobiont surveys — the archive's largest thematic slice.",
    href: "/search?organism=coral%20metagenome",
    approx: "≈4.4k runs",
  },
  {
    id: "coronavirus",
    icon: "🦠",
    title: "Coronavirus surveillance",
    blurb: "SARS-CoV-2, MERS-CoV and related coronaviruses from Saudi submissions.",
    href: "/search?q=coronavirus",
    approx: "≈1k runs",
  },
  {
    id: "amr-kpneumoniae",
    icon: "🧫",
    title: "AMR: K. pneumoniae",
    blurb: "Klebsiella pneumoniae surveillance, including the 11227-1 study strain.",
    href: "/search?q=Klebsiella%20pneumoniae",
    approx: "≈2.3k runs",
  },
  {
    id: "amr-saureus",
    icon: "🧫",
    title: "AMR: S. aureus",
    blurb: "Staphylococcus aureus runs — clinical and environmental submissions.",
    href: "/search?organism=Staphylococcus%20aureus",
    approx: "≈1.9k runs",
  },
  {
    id: "amr-abaumannii",
    icon: "🧫",
    title: "AMR: A. baumannii",
    blurb: "Acinetobacter baumannii — a leading AMR pathogen in the archive.",
    href: "/search?organism=Acinetobacter%20baumannii",
    approx: "≈1.8k runs",
  },
  {
    id: "date-palm",
    icon: "🌴",
    title: "Date palm phytobiome",
    blurb: "Phoenix dactylifera agriculture — Saudi date palm microbiome studies.",
    href: "/search?organism=Phoenix%20dactylifera",
    approx: "≈470 runs",
  },
];