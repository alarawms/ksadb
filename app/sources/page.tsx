// Data sources — the provenance ledger. Every field in the catalog traces
// to one of these sources; nothing here is invented. Static page: zero D1.
export const metadata = {
  title: "Data sources — KSADB",
  description:
    "The sources KSADB harvests from, how often, and what lands where — the provenance ledger for the Saudi genomic sequencing catalog.",
};

const SOURCES = [
  {
    name: "European Nucleotide Archive (ENA)",
    role: "Primary intake",
    detail:
      "Run-, sample- and study-level metadata for all Saudi submissions. Harvested nightly via the portal API (incremental) and re-pulled in full every Sunday. The country = SA filter is applied at harvest, so the catalog only ever holds Saudi-tagged runs.",
    lands: "v1 runs, v2 star tables (by-submitter, by-organism, by-platform, …)",
    url: "https://www.ebi.ac.uk/ena",
  },
  {
    name: "NCBI SRA",
    role: "Secondary intake",
    detail:
      "Runinfo plus esearch/esummary for runs ENA misses. Note: NCBI tags zero Saudi runs before 2012 — the archive-tagged corpus starts 2011-12-13.",
    lands: "v1 runs (deduplicated against ENA)",
    url: "https://www.ncbi.nlm.nih.gov/sra",
  },
  {
    name: "BioProject / BioSamples",
    role: "Project structure",
    detail:
      "Study↔run linkage and project-level descriptions. The institution→BioProject aggregate (O7) is computed from these and served as an open artifact.",
    lands: "studies, study pages, institution→BioProject JSON",
    url: "https://www.ncbi.nlm.nih.gov/bioproject",
  },
  {
    name: "OpenAlex",
    role: "Publications & citations",
    detail:
      "The weekly literature job links Saudi BioProjects to published works and sums their citations (O9: 327/730 projects linked, 474 papers, ~20k citations). OpenAlex is open metadata — no paywall, no API key.",
    lands: "publications.json aggregate → Insights, Follow digests",
    url: "https://openalex.org",
  },
  {
    name: "ENA taxonomy + ENVO",
    role: "Organism & environment ontology",
    detail:
      "Scientific names mapped to NCBI taxonomy; habitat/environment labels mapped to ENVO (O1 ontology mapping). This is what powers the pathogen, organism and habitat lenses.",
    lands: "taxa.json, organism-environment.json artifacts",
    url: "https://environment.data.ac.uk/oxml/envo",
  },
  {
    name: "FHRS curation backbone",
    role: "Value-added curation",
    detail:
      "Institution harmonization and habitat corrections are overlay events on the FHRS backbone — originals stay frozen. The state of each mapping (curated / predicted / unmapped) is shown everywhere it's used.",
    lands: "institutions.json states, curation ledger",
    url: "https://github.com/alarawms/fhrs",
  },
];

export default function SourcesPage() {
  return (
    <div className="space-y-5">
      <header className="space-y-2">
        <h1 className="text-2xl font-bold">Data sources</h1>
        <p className="max-w-3xl text-sm text-[var(--text-dim)]">
          KSADB is a lens over public archives. This is the provenance
          ledger: every field in the catalog traces to one of these sources,
          harvested on a schedule, with the value-added layer labeled as
          such.
        </p>
      </header>

      <div className="grid gap-3 md:grid-cols-2">
        {SOURCES.map((s) => (
          <div key={s.name} className="card space-y-2 p-4">
            <div className="flex items-baseline justify-between gap-2">
              <a
                className="link font-semibold"
                href={s.url}
                target="_blank"
                rel="noreferrer"
              >
                {s.name}
              </a>
              <span className="badge badge-accent shrink-0">{s.role}</span>
            </div>
            <p className="text-sm text-[var(--text-dim)]">{s.detail}</p>
            <p className="text-xs">
              <span className="text-[var(--text-faint)]">Lands in: </span>
              <span className="font-mono text-[var(--text-dim)]">{s.lands}</span>
            </p>
          </div>
        ))}
      </div>

      <section className="card p-4 text-sm" aria-label="Provenance rule">
        <p className="font-semibold">The provenance rule</p>
        <p className="mt-2 text-[var(--text-dim)]">
          Catalogued data keeps its ENA/NCBI source terms. KSADB's own layer
          — harmonized institution names, curation states, publication links
          — is labeled as such everywhere it appears and auditable through
          the overlay ledger. The platform code is GNU GPL-3.0-or-later; see
          the{" "}
          <a
            className="link"
            href="https://ksadb.malarawi.sa/data"
          >
            Open data
          </a>{" "}
          page for downloadable aggregates with row counts and provenance.
        </p>
      </section>
    </div>
  );
}