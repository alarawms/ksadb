// Data submission — the honest intake story. KSADB never accepts raw
// uploads (free tier, no raw reads stored): public archives are the
// intake, KSADB is the lens. Static page: zero D1.
import Link from "next/link";

export const metadata = {
  title: "Data submission — KSADB",
  description:
    "How Saudi sequencing data reaches KSADB: submit to ENA/SRA with the right tags and the nightly sync harvests it automatically.",
};

export default function SubmitPage() {
  return (
    <div className="space-y-5">
      <header className="space-y-2">
        <h1 className="text-2xl font-bold">Data submission</h1>
        <p className="max-w-3xl text-sm text-[var(--text-dim)]">
          KSADB does not accept raw uploads. It is a lens over public
          archives, and the reads stay where they belong. If your data is
          deposited in ENA or NCBI SRA with the right tags, the nightly sync
          harvests it automatically. Three paths in, depending on what you
          bring.
        </p>
      </header>

      <div className="grid gap-3 lg:grid-cols-3">
        <div className="card space-y-2 p-4">
          <span className="badge badge-accent">path 1 · the main one</span>
          <h2 className="font-semibold">Your data is already here if it's public</h2>
          <ol className="list-decimal space-y-1.5 pl-4 text-sm text-[var(--text-dim)]">
            <li>
              Submit to <a className="link" href="https://www.ebi.ac.uk/ena" target="_blank" rel="noreferrer">ENA</a> or{" "}
              <a className="link" href="https://www.ncbi.nlm.nih.gov/sra" target="_blank" rel="noreferrer">NCBI SRA</a>{" "}
              (via your national center or directly).
            </li>
            <li>
              Tag <code className="font-mono text-xs">country = SA</code> on
              the sample; that is what KSADB filters on. Untagged Saudi runs
              are invisible to every view.
            </li>
            <li>
              Wait for the nightly (03:23 UTC incremental; Sunday full
              re-pull). New runs appear in Search within a day.
            </li>
          </ol>
        </div>

        <div className="card space-y-2 p-4">
          <span className="badge">path 2 · institutions</span>
          <h2 className="font-semibold">Onboard your institution</h2>
          <p className="text-sm text-[var(--text-dim)]">
            Consistent <code className="font-mono text-xs">center_name</code>{" "}
            spellings produce a clean entry on the Institutions page;
            one-off variants show as <em>unmapped</em> until curated. For a
            recurring flow (a lab that sequences on behalf of others), tell
            us via{" "}
            <Link href="/your-work" className="link">
              Tell us about your work
            </Link>.
            Institution onboarding on the FHRS curation backbone is the
            next step, and early requests shape it.
          </p>
        </div>

        <div className="card space-y-2 p-4">
          <span className="badge">path 3 · corrections</span>
          <h2 className="font-semibold">Corrections & enrichments</h2>
          <p className="text-sm text-[var(--text-dim)]">
            Fixes to KSADB's value-added layer (institution names, habitat
            labels) are <strong>overlay events</strong>. The original
            archive values are never mutated. If a mapping is wrong or a
            habitat is mislabeled, open an issue on the repo or tell us via
            the work form; curation lands as a recorded event with
            provenance.
          </p>
        </div>
      </div>

      <section className="card p-4 text-sm" aria-label="Tags that help">
        <p className="font-semibold">Tags that make curation easier</p>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-[var(--text-dim)]">
          <li>Scientific organism name on every sample (<code className="font-mono text-xs">scientific_name</code>)</li>
          <li>
            <code className="font-mono text-xs">collection_date</code> in a
            parseable form (ISO 8601 preferred; free text is normalized
            best-effort and counted as unparsable otherwise)
          </li>
          <li>A BioProject that groups related runs; KSADB links studies to publications weekly</li>
        </ul>
        <p className="mt-3">
          <Link href="https://docs.ksadb.malarawi.sa/wiki/submitting-to-ksadb/" className="link">
            Wiki: the full intake path →
          </Link>
        </p>
      </section>
    </div>
  );
}