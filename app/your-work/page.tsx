"use client";

// Tell us about your work — the participation form and the seed of the
// future personal space. No backend: the form assembles a prefilled GitHub
// issue (public, community-visible) or an email (private). Nothing leaves
// the browser until you press a button.
import { useState } from "react";

const INTENTS = [
  ["run-analysis", "Run analysis on Saudi data (HPC/cloud)"],
  ["contribute-data", "Contribute data or an institution"],
  ["collaborate", "Collaborate on a study using KSADB"],
  ["other", "Something else"],
] as const;

export default function YourWorkPage() {
  const [form, setForm] = useState({
    name: "",
    institution: "",
    email: "",
    title: "",
    accessions: "",
    intent: "run-analysis",
    notes: "",
  });
  const [sent, setSent] = useState<string | null>(null);

  const set =
    (k: string) =>
    (
      e: React.ChangeEvent<
        HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
      >,
    ) =>
      setForm({ ...form, [k]: e.target.value });

  const body = `**Name:** ${form.name}\n**Institution:** ${form.institution}\n**Email:** ${form.email}\n**Intent:** ${form.intent}\n\n**Accessions / collection reference:**\n${form.accessions || "(none)"}\n\n**About the work:**\n${form.notes || "(none)"}`;
  const ghUrl = `https://github.com/alarawms/ksadb/issues/new?${new URLSearchParams({
    title: `[your-work] ${form.title || "Work proposal"}`,
    body,
    labels: "your-work",
  })}`;
  const mailUrl = `mailto:mohammed.alarawi@shams.gov.sa?${new URLSearchParams({
    subject: `[KSADB] ${form.title || "Work proposal"}`,
    body,
  })}`;

  const field =
    "input w-full";
  const label =
    "mb-1 block text-xs font-medium text-[var(--text-dim)]";

  return (
    <div className="space-y-5">
      <header className="space-y-2">
        <h1 className="text-2xl font-bold">Tell us about your work</h1>
        <p className="max-w-3xl text-sm text-[var(--text-dim)]">
          Using Saudi genomic data — running a pipeline on an HPC cluster,
          curating a collection, building on the open aggregates? Tell us.
          It shapes what the catalog builds next, and it's the first step
          toward personal workspaces.
        </p>
      </header>

      <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
        <form
          className="card space-y-3 p-4"
          onSubmit={(e) => e.preventDefault()}
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className={label} htmlFor="yw-name">Name</label>
              <input id="yw-name" className={field} value={form.name} onChange={set("name")} data-1p-ignore />
            </div>
            <div>
              <label className={label} htmlFor="yw-inst">Institution</label>
              <input id="yw-inst" className={field} value={form.institution} onChange={set("institution")} data-1p-ignore />
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className={label} htmlFor="yw-email">Email (stays in the message you send)</label>
              <input id="yw-email" type="email" className={field} value={form.email} onChange={set("email")} data-1p-ignore />
            </div>
            <div>
              <label className={label} htmlFor="yw-intent">What do you want to do?</label>
              <select id="yw-intent" className={field} value={form.intent} onChange={set("intent")}>
                {INTENTS.map(([value, lbl]) => (
                  <option key={value} value={value}>{lbl}</option>
                ))}
              </select>
            </div>
          </div>
          <div>
            <label className={label} htmlFor="yw-title">Project title</label>
            <input id="yw-title" className={field} value={form.title} onChange={set("title")} placeholder="e.g. AMR surveillance of K. pneumoniae from Riyadh hospital effluents" data-1p-ignore />
          </div>
          <div>
            <label className={label} htmlFor="yw-acc">Accessions or collection reference (optional)</label>
            <textarea id="yw-acc" className="input w-full font-mono text-xs" rows={2} value={form.accessions} onChange={set("accessions")} placeholder="SRR1234567, SRR1234568 — or a link to a collection you saved" data-1p-ignore />
          </div>
          <div>
            <label className={label} htmlFor="yw-notes">About the work</label>
            <textarea id="yw-notes" className="input w-full" rows={4} value={form.notes} onChange={set("notes")} placeholder="What you're doing, what compute you have (HPC/cloud), what you'd need from the catalog" data-1p-ignore />
          </div>
          <div className="flex flex-wrap gap-2 pt-1">
            <a
              className="btn btn-accent"
              href={ghUrl}
              target="_blank"
              rel="noreferrer"
              onClick={() => setSent("Opening GitHub — the issue is public; review it before posting.")}
            >
              Open as GitHub issue
            </a>
            <a
              className="btn"
              href={mailUrl}
              onClick={() => setSent("Opening your email client — this message stays private.")}
            >
              Email it instead
            </a>
          </div>
          {sent && (
            <p className="text-xs text-[var(--text-dim)]" role="status">
              {sent}
            </p>
          )}
          <p className="text-xs text-[var(--text-dim)]">
            Nothing is stored by KSADB: the GitHub issue is public and
            community-visible; the email goes straight to the maintainer.
            Fields are required only for what you actually send.
          </p>
        </form>

        <aside className="space-y-3">
          <div className="card space-y-2 p-4">
            <span className="badge badge-warn">soon</span>
            <h2 className="font-semibold">Your space</h2>
            <p className="text-sm text-[var(--text-dim)]">
              Personal workspaces are the next chapter: saved collections
              tied to your identity, project pages that link your runs to
              your publications, pipeline runs you can re-execute, and a
              citation trail for data you've used.
            </p>
            <p className="text-sm text-[var(--text-dim)]">
              No accounts exist yet — and none will be built on a guess.
              Tell us about your work and you'll be first in line when the
              slot opens.
            </p>
          </div>
          <div className="card p-4 text-sm">
            <p className="font-semibold">Meanwhile</p>
            <ul className="mt-2 list-disc space-y-1 pl-4 text-[var(--text-dim)]">
              <li>
                <a className="link" href="https://ksadb.malarawi.sa/pipelines" target="_blank" rel="noreferrer">
                  Pipelines
                </a>{" "}
                — bring a collection to any HPC or cloud
              </li>
              <li>
                <a className="link" href="https://ksadb.malarawi.sa/data" target="_blank" rel="noreferrer">
                  Open data
                </a>{" "}
                — every aggregate, downloadable
              </li>
              <li>
                <a className="link" href="https://ksadb.malarawi.sa/submit" target="_blank" rel="noreferrer">
                  Data submission
                </a>{" "}
                — get your data into the catalog
              </li>
            </ul>
          </div>
        </aside>
      </div>
    </div>
  );
}