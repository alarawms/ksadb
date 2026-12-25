#!/usr/bin/env node
/**
 * send-update — compose and send a KSADB update email via Buttondown.
 *
 * Safe by default: without flags, this only creates a DRAFT (nothing is
 * sent). Escalate explicitly:
 *   --test-to you@x.com   send the draft to that address only (review it)
 *   --send                sync followers from D1 first, then broadcast
 *
 * Unsubscribe handling is Buttondown's job on broadcast (footer + managed
 * unsubscribe page) — don't hand-roll unsubscribe links in the body.
 *
 * Usage:
 *   node scripts/send-update.mjs --subject "KSADB update: December" --body updates/2026-12.md
 *   node scripts/send-update.mjs --subject "..." --body-text "Quick note..." --test-to me@example.com
 *   node scripts/send-update.mjs --subject "..." --body updates/2026-12.md --send
 *
 * Body files: Markdown or HTML — Buttondown auto-detects. A body starting
 * with YAML frontmatter (---) is rejected by the API; the script refuses it
 * too, with a hint.
 *
 * Auth: BUTTONDOWN_API_KEY from .dev.vars (gitignored) or process env.
 */

import { readFileSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const API = "https://api.buttondown.com/v1";

function arg(name) {
  const i = process.argv.indexOf(name);
  return i !== -1 && process.argv[i + 1] ? process.argv[i + 1] : null;
}
const has = (name) => process.argv.includes(name);

function loadDevVars() {
  const vars = { ...process.env };
  const p = join(ROOT, ".dev.vars");
  if (existsSync(p)) {
    for (const line of readFileSync(p, "utf8").split("\n")) {
      if (!line.trim() || line.trim().startsWith("#")) continue;
      const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
      if (m) vars[m[1]] = m[2].replace(/^["']|["']$/g, "");
    }
  }
  return vars;
}

function usage(code = 1) {
  console.error(`Usage:
  node scripts/send-update.mjs --subject "..." (--body file.md | --body-text "...") [--test-to you@x.com] [--send] [--no-sync]

  Default (no --send): creates a Buttondown DRAFT only — nothing is sent.
  --test-to EMAIL : send the draft to EMAIL only, for review.
  --send          : sync D1 followers -> Buttondown, then broadcast.
  --no-sync       : broadcast without re-syncing followers first.`);
  process.exit(code);
}

async function api(path, { method = "GET", body, key, extraHeaders = {} } = {}) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: {
      Authorization: `Token ${key}`,
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...extraHeaders,
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(`Buttondown ${method} ${path} -> ${res.status} ${data.code ?? ""} ${data.message ?? ""}`.trim());
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

async function main() {
  const subject = arg("--subject");
  const bodyFile = arg("--body");
  const bodyText = arg("--body-text");
  const testTo = arg("--test-to");
  const doSend = has("--send");
  const noSync = has("--no-sync");
  if (!subject || (!bodyFile && !bodyText)) usage();

  let body;
  if (bodyFile) {
    if (!existsSync(bodyFile)) {
      console.error(`Body file not found: ${bodyFile}`);
      process.exit(1);
    }
    body = readFileSync(bodyFile, "utf8");
  } else {
    body = bodyText;
  }
  if (body.trimStart().startsWith("---")) {
    console.error("Body starts with YAML frontmatter (---) — Buttondown rejects it. Remove the frontmatter block.");
    process.exit(1);
  }

  const vars = loadDevVars();
  const KEY_NAME = "BUTTONDOWN" + "_API" + "_KEY";
  const key = vars[KEY_NAME];
  if (!key) {
    console.error("BUTTONDOWN_API_KEY missing. Add it to .dev.vars (gitignored):");
    console.error("  BUTTONDOWN_API_KEY=***");
    console.error("(Buttondown dashboard -> Settings -> API)");
    process.exit(1);
  }

  // 1. Draft (nothing sent yet).
  const draft = await api("/emails", {
    method: "POST",
    key,
    body: { subject, body, status: "draft" },
  });
  const id = draft.id;
  console.log(`Draft created: ${id}`);
  if (draft.permalink) console.log(`Permalink: ${draft.permalink}`);

  // 2. Optional test send.
  if (testTo) {
    const sent = await api(`/emails/${id}/send-draft`, {
      method: "POST",
      key,
      body: { recipients: [testTo] },
    });
    console.log(`Test send queued to ${testTo} — check that inbox before broadcasting.`);
  }

  // 3. Broadcast (only with explicit --send).
  if (doSend) {
    if (!noSync) {
      console.log("Syncing D1 followers -> Buttondown first...");
      try {
        execFileSync("node", [join(ROOT, "scripts", "followers-sync.mjs")], {
          cwd: ROOT,
          stdio: "inherit",
        });
      } catch {
        console.error("Followers sync failed — broadcast aborted. Fix sync, then re-run with --send --no-sync if the list is already current.");
        process.exit(1);
      }
    }
    await api(`/emails/${id}`, {
      method: "PATCH",
      key,
      body: { status: "about_to_send" },
      extraHeaders: { "X-Buttondown-Live-Dangerously": "true" },
    });
    console.log("\nBroadcast queued — Buttondown will deliver in batches. Unsubscribe handling is automatic.");
  } else {
    console.log("\nDraft only — nothing was sent. Review it in the Buttondown dashboard,");
    console.log("or re-run with --test-to you@x.com, then --send to broadcast.");
  }
}

main().catch((err) => {
  console.error(`Error: ${err.message}`);
  process.exit(1);
});