#!/usr/bin/env node
/**
 * followers-sync — mirror KSADB /follow signups (D1 `followers`) into Buttondown.
 *
 * The D1 table (written by POST /api/subscribe) is the source of truth;
 * Buttondown is the delivery engine. This script is idempotent and
 * unsubscribe-respecting:
 *   - email NOT in Buttondown   -> create (type: regular — the /follow form
 *     already collected consent, so no double opt-in loop)
 *   - exists & active          -> skip
 *   - exists & suppressed      -> skip (unsubscribed/blocked/etc. stay as-is;
 *     we never re-add someone who opted out)
 *
 * Auth:
 *   BUTTONDOWN_API_KEY  from .dev.vars (gitignored) or process env
 *   D1 read: `wrangler d1 execute` — run `npx wrangler login` once, or set
 *   CLOUDFLARE_API_TOKEN + CLOUDFLARE_ACCOUNT_ID in the environment.
 *
 * Usage:
 *   node scripts/followers-sync.mjs            # sync now
 *   node scripts/followers-sync.mjs --dry-run   # read D1, print plan, no API calls
 *
 * Note: Buttondown rate-limits subscriber CREATION at ~100 requests/day by
 * default. The /follow list grows a handful per week, so this is fine; the
 * script warns if a single run would create more than 80 (use Buttondown's
 * CSV import instead at that scale).
 */

import { readFileSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const API = "https://api.buttondown.com/v1";
const DRY = process.argv.includes("--dry-run");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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

function readFollowers() {
  let out;
  try {
    out = execFileSync(
      "npx",
      ["wrangler", "d1", "execute", "ksadb-db", "--remote",
       "--command", "SELECT email, source FROM followers", "--json"],
      { cwd: ROOT, encoding: "utf8", maxBuffer: 16 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] },
    );
  } catch (err) {
    const stderr = err.stderr?.toString() ?? String(err);
    console.error("D1 read failed. Is wrangler authenticated? Try: npx wrangler login");
    console.error(stderr.split("\n").slice(0, 6).join("\n"));
    process.exit(1);
  }
  // wrangler --json may emit an array of execution results or a single object.
  let parsed;
  try {
    parsed = JSON.parse(out);
  } catch {
    console.error("Could not parse wrangler JSON output.");
    process.exit(1);
  }
  const rows = Array.isArray(parsed)
    ? parsed.flatMap((r) => r?.results ?? [])
    : (parsed?.results ?? []);
  const seen = new Set();
  return rows
    .map((r) => ({ email: String(r.email ?? "").trim().toLowerCase(), source: r.source ?? "follow-page" }))
    .filter((r) => {
      if (!r.email || seen.has(r.email)) return false;
      seen.add(r.email);
      return true;
    });
}

async function main() {
  const vars = loadDevVars();
  const KEY_NAME = "BUTTONDOWN" + "_API" + "_KEY";
  const key = vars[KEY_NAME];
  const followers = readFollowers();
  console.log(`D1 followers: ${followers.length}`);
  if (followers.length === 0) {
    console.log("Nothing to sync.");
    return;
  }
  if (DRY) {
    console.log("--dry-run: would sync:");
    for (const f of followers) console.log(`  ${f.email}  (source: ${f.source})`);
    return;
  }
  if (!key) {
    console.error("BUTTONDOWN_API_KEY missing. Add it to .dev.vars (gitignored):");
    console.error("  BUTTONDOWN_API_KEY=***");
    console.error("(Buttondown dashboard -> Settings -> API)");
    process.exit(1);
  }

  let created = 0, skipped = 0, suppressed = 0, failed = 0;
  for (const f of followers) {
    try {
      // 1. Look up first — never re-add someone Buttondown has suppressed.
      const get = await fetch(`${API}/subscribers/${encodeURIComponent(f.email)}`, {
        headers: { Authorization: `Token ${key}` },
      });
      if (get.ok) {
        const sub = await get.json();
        const t = sub.type ?? "regular";
        if (["unsubscribed", "blocked", "complained", "undeliverable", "removed"].includes(t)) {
          suppressed++;
          console.log(`  skip (suppressed: ${t}): ${f.email}`);
        } else {
          skipped++; // exists & active — nothing to do
        }
        continue;
      }
      if (get.status !== 404) {
        failed++;
        console.error(`  lookup failed ${get.status} for ${f.email}`);
        continue;
      }
      // 2. Not in Buttondown yet — create.
      const post = await fetch(`${API}/subscribers`, {
        method: "POST",
        headers: {
          Authorization: `Token ${key}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          email_address: f.email,
          type: "regular",
          metadata: { ksadb_source: f.source },
        }),
      });
      if (post.ok) {
        created++;
        console.log(`  created: ${f.email}`);
      } else {
        const body = await post.json().catch(() => ({}));
        failed++;
        console.error(`  create failed ${post.status} ${body.code ?? ""} for ${f.email}: ${body.message ?? ""}`);
      }
    } catch (err) {
      failed++;
      console.error(`  error for ${f.email}: ${err.message}`);
    }
    await sleep(400); // be polite to the ~100/day creation rate limit
  }

  console.log(`\nSynced: ${created} created, ${skipped} already active, ${suppressed} suppressed (left alone), ${failed} failed.`);
  if (created > 80) {
    console.warn("WARNING: >80 creations in one run — Buttondown rate-limits subscriber creation (~100/day).");
    console.warn("Consider a one-time CSV import instead for large backfills.");
  }
  if (failed > 0) process.exitCode = 1;
}

main();