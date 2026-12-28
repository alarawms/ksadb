"use client";

import { useMemo } from "react";

import { useQuery } from "@/lib/useQuery";
import type { ManifestAgg } from "@/lib/api";

const SITE = "https://ksadb.malarawi.sa";

// Editorial catalog keyed by aggregate name. Unknown names that appear in
// the manifest still render (raw name + provenance) — never hidden.
const CATALOG: Record<string, { title: string; blurb: string }> = {
  summary: { title: "Headline statistics", blurb: "Saudi-scope totals: runs, projects, institutions, platforms, strategies, date range." },
  "v1-summary": { title: "Flat-catalog count", blurb: "Total rows of the v1 serving table; unfiltered search totals are served from this." },
  institutions: { title: "Institution leaderboard", blurb: "Runs per institution with curated/predicted curation states and raw-name variants." },
  "institution-projects": { title: "Institution → BioProject lists", blurb: "Per-institution project lists with keywords, organisms, and ENVO habitat labels." },
  "by-organism": { title: "Runs by organism", blurb: "Run counts per organism/taxon with NCBI tax IDs." },
  "by-submitter": { title: "Runs by submitter", blurb: "Run counts per submitter center (alias-merged)." },
  "by-platform": { title: "Runs by sequencing platform", blurb: "Run counts per instrument platform." },
  "by-strategy": { title: "Runs by library strategy", blurb: "Run counts per sequencing strategy (WGS, amplicon, …)." },
  "by-country": { title: "Runs by country", blurb: "Run counts grouped by sample country." },
  "by-region": { title: "Runs by region", blurb: "Run counts grouped by sampling region." },
  "by-environment": { title: "Habitat profile", blurb: "Global ENVO habitat profile + ontology coverage breakdown." },
  "by-month-dim": { title: "Publication timeline", blurb: "Runs per study month split by habitat / institution / curation state." },
  "by-collection-year": { title: "Sampling timeline", blurb: "Runs per sample collection year; unparseable free-text dates are counted, never dropped." },
  publications: { title: "Publications & impact", blurb: "Study → publication linkage with citation counts (Europe PMC, NCBI elink, OpenAlex/Crossref)." },
  manifest: { title: "This index", blurb: "The manifest itself: per-artifact size + freshness." },
};

// Display order for known names; manifest extras follow alphabetically.
const ORDER = [
  "summary", "v1-summary", "institutions", "institution-projects",
  "by-organism", "by-submitter", "by-platform", "by-strategy",
  "by-country", "by-region", "by-environment",
  "by-month-dim", "by-collection-year", "publications", "manifest",
];

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(2)} MB`;
}

function formatDate(g: string | null | undefined): string {
  return g ? g.slice(0, 10) : "—";
}

export default function DataPage() {
  const q = useQuery<ManifestAgg>("/v2/stats/manifest");
  const files = q.data?.files ?? [];

  const ordered = useMemo(() => {
    const byName = new Map(files.map((f) => [f.name, f]));
    const known = ORDER.filter((n) => byName.has(n)).map((n) => byName.get(n)!);
    const extra = files
      .filter((f) => !ORDER.includes(f.name))
      .sort((a, b) => a.name.localeCompare(b.name));
    return [...known, ...extra];
  }, [files]);

  const curlLoop = ordered
    .map((f) => `curl -sf "${SITE}/api/v2/stats/${f.name}" -o "${f.file}" || echo "skip ${f.name}"`)
    .join(" \\\n  ");

  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-6">
      <header>
        <h1 className="text-2xl font-bold tracking-tight">Open data</h1>
        <p className="mt-2 text-sm text-dim">
          KSADB&apos;s value-added layers — harmonized institutions, ontology-mapped
          organisms, publication linkage, sampling timelines — as a free knowledge
          commons. Every artifact below is plain JSON, served from object storage
          at zero query cost: read it, download it, mirror it, build on it.
        </p>
      </header>

      <section className="card p-4 text-sm">
        <h2 className="text-base font-semibold">License &amp; provenance</h2>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-dim">
          <li>
            Platform code:{" "}
            <a className="underline" href="https://www.gnu.org/licenses/gpl-3.0.html">
              GNU GPL-3.0-or-later
            </a>{" "}
            (<a className="underline" href="https://github.com/alarawms/ksadb">repository</a>).
          </li>
          <li>
            Data: derived from the public <strong>ENA</strong> and <strong>NCBI SRA</strong>{" "}
            archives; the underlying records keep their source terms. Scope:{" "}
            <code>country = SA</code> (Saudi Arabia).
          </li>
          <li>
            Curation is an <strong>overlay</strong>: corrections never mutate original
            values — raw archives stay frozen and citable.
          </li>
          <li>
            Honest numbers: where a field is unparseable (e.g. free-text collection
            dates), the count is reported as unparsed — never silently dropped.
          </li>
          <li>
            Powered by <strong>DeepCARES</strong> digital brain.
          </li>
        </ul>
      </section>

      <section>
        <h2 className="mb-2 text-lg font-semibold">Artifacts</h2>
        {q.error && q.error.includes("404") ? (
          <p className="card p-4 text-sm text-dim">
            The manifest is not built yet — the nightly sync (03:23 UTC) builds and
            publishes it. In production it lands after the midnight D1 quota reset.
          </p>
        ) : (
          <div className="card overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b text-[11px] uppercase tracking-wide text-dim">
                  <th className="px-3 py-2">Artifact</th>
                  <th className="px-3 py-2">Size</th>
                  <th className="px-3 py-2">Updated</th>
                  <th className="px-3 py-2 text-right">Download</th>
                </tr>
              </thead>
              <tbody>
                {ordered.map((f) => {
                  const meta = CATALOG[f.name];
                  return (
                    <tr key={f.name} className="border-b last:border-b-0 align-top">
                      <td className="px-3 py-2">
                        <div className="font-medium">{meta?.title ?? f.name}</div>
                        <div className="mt-0.5 text-[12px] text-dim">
                          {meta?.blurb ?? "Aggregated by the nightly sync."}
                        </div>
                        <code className="mt-0.5 block text-[11px] text-dim">{f.file}</code>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-dim">
                        {formatBytes(f.bytes)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-dim">
                        {formatDate(f.generated_at)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-right">
                        <a
                          className="btn text-[12px]"
                          href={`/api/v2/stats/${f.name}`}
                          download={f.file}
                        >
                          JSON
                        </a>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="card p-4">
        <h2 className="text-base font-semibold">Mirror everything</h2>
        <p className="mt-1 text-sm text-dim">
          One loop, no keys, no rate wall — the same endpoints the site itself uses:
        </p>
        <pre className="mt-2 overflow-x-auto rounded border p-3 text-[12px]"
          style={{ borderColor: "var(--border)", background: "var(--surface-2, transparent)" }}>
          <code>
{`BASE=${SITE}/api/v2/stats
mkdir -p ksadb-data && cd ksadb-data
${curlLoop}`}
          </code>
        </pre>
        <p className="mt-2 text-[12px] text-dim">
          The freshness index itself:{" "}
          <a className="underline" href={`${SITE}/api/v2/stats/manifest`} download="manifest.json">
            manifest.json
          </a>
        </p>
      </section>

      <section className="card p-4 text-sm">
        <h2 className="text-base font-semibold">How it&apos;s made</h2>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-dim">
          <li><strong>Nightly 03:23 UTC</strong> — incremental archive refresh + aggregate rebuild (manifest included).</li>
          <li><strong>Sunday 04:23 UTC</strong> — full re-harvest from ENA + NCBI.</li>
          <li><strong>Sunday 05:53 UTC</strong> — publication linkage refresh (Europe PMC, NCBI elink, OpenAlex/Crossref).</li>
          <li>
            Serving costs one object read per request — no database queries on any
            path. Aggregates are precomputed at sync time, on the free tier, by
            design.
          </li>
        </ul>
      </section>
    </div>
  );
}