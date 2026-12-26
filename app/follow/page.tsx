"use client";

import { useState } from "react";

type Status = "idle" | "sending" | "done" | "error";

/** Interest tags offered at signup — mirrors INTEREST_TAGS in the endpoint. */
const INTERESTS: [string, string][] = [
  ["data", "New data layers"],
  ["features", "New features"],
  ["publications", "Publication linkage"],
  ["pipelines", "Pipeline tools"],
];

/**
 * /follow — email signup for KSADB updates.
 *
 * Posts JSON to /api/subscribe. The hidden "company" field is a honeypot:
 * real users never see it; bots that fill it are silently dropped by the
 * endpoint before any D1 write.
 */
export default function FollowPage() {
  const [email, setEmail] = useState("");
  const [status, setStatus] = useState<Status>("idle");
  const [message, setMessage] = useState("");
  const [interests, setInterests] = useState<string[]>([]);

  function toggleInterest(tag: string) {
    setInterests((prev) =>
      prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag],
    );
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setStatus("sending");
    setMessage("");
    try {
      const res = await fetch("/api/subscribe", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email, source: "follow-page", interests }),
      });
      const body = (await res.json().catch(() => ({}))) as { message?: string };
      if (!res.ok) {
        setStatus("error");
        setMessage(body.message ?? "Something went wrong — please try again.");
        return;
      }
      setStatus("done");
      setMessage("You're on the list. Thanks for following KSADB.");
    } catch {
      setStatus("error");
      setMessage("Network error — please try again.");
    }
  }

  return (
    <div className="mx-auto max-w-xl">
      <h1 className="text-2xl font-bold tracking-tight">Follow KSADB</h1>
      <p className="mt-2 text-sm" style={{ color: "var(--text-dim)" }}>
        Get an email when something new lands in the Saudi sequence database —
        new data layers, features, and publication linkage. No spam, one-click
        unsubscribe, and we never share your address.
      </p>

      {status === "done" ? (
        <div
          className="card mt-6 p-6 text-center"
          role="status"
        >
          <p className="text-lg font-semibold">✓ You&apos;re on the list</p>
          <p className="mt-2 text-sm" style={{ color: "var(--text-dim)" }}>
            {message}
          </p>
        </div>
      ) : (
        <form onSubmit={onSubmit} className="card mt-6 space-y-4 p-6" noValidate>
          <div>
            <label htmlFor="follow-email" className="mb-1 block text-sm font-medium">
              Email address
            </label>
            <input
              id="follow-email"
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              className="input w-full"
              disabled={status === "sending"}
            />
          </div>

          <fieldset className="space-y-2">
            <legend className="mb-1 block text-sm font-medium">
              What do you want to hear about?
            </legend>
            {INTERESTS.map(([tag, label]) => (
              <label
                key={tag}
                className="flex items-center gap-2 text-sm"
                style={{ color: "var(--text-dim)" }}
              >
                <input
                  type="checkbox"
                  checked={interests.includes(tag)}
                  onChange={() => toggleInterest(tag)}
                  className="h-4 w-4"
                  style={{ accentColor: "var(--accent)" }}
                />
                {label}
              </label>
            ))}
            <p className="text-xs" style={{ color: "var(--text-faint)" }}>
              Pick any — or none, and we'll send everything.
            </p>
          </fieldset>

          {/* Honeypot — visually hidden from users, irresistible to bots. */}
          <div className="absolute -left-[9999px] h-0 w-0 overflow-hidden" aria-hidden="true">
            <label htmlFor="follow-company">Company</label>
            <input id="follow-company" type="text" name="company" tabIndex={-1} autoComplete="off" />
          </div>

          {status === "error" && (
            <p className="text-sm badge-danger rounded px-3 py-2" role="alert">
              {message}
            </p>
          )}

          <button
            type="submit"
            className="btn btn-accent w-full"
            disabled={status === "sending" || email.trim() === ""}
          >
            {status === "sending" ? "Signing up…" : "Keep me posted"}
          </button>

          <p className="text-xs" style={{ color: "var(--text-dim)" }}>
            By signing up you agree to receive occasional KSADB update emails.
            Unsubscribe anytime.
          </p>
        </form>
      )}
    </div>
  );
}