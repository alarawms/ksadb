# User Spaces v1 — Design Spec

**Date:** 2026-12-30
**Status:** Draft for owner review (pre-implementation; no code written)
**Repo:** alarawms/ksadb (anchor — user-space backbone) · covers ksadb.deepcares.sa, deepcares.sa, fhrs.deepcares.sa
**Author:** Sanad (with @ops ground-truth + live probes)

---

## 1. Goal

Give each platform a **user space** — accounts, personal collections/workspaces, GitHub
linkage with automatic repo creation, and bring-your-own-LLM chat over a user's own data —
while **curation/admin access is restricted to assigned users only**.

Three surfaces, one IdP, one auth pattern, three separate user spaces.

---

## 2. Verified current state (live probes, 2026-12-30)

### deepcares.sa
- Public, behind Cloudflare → Pangolin droplet (165.232.82.250) → WireGuard newt → **ms01**.
- nginx container `deepcares` serves the static Vite/React build (canonical, live).
- `deepcares-platform-api` container: stdlib Python + SQLite, `:8090`, `/api/` proxied by nginx, DB `platform.db`.
- Auth today: **bearer-token admin only** — no OIDC adapter on the API yet.
- Routes: `/portal`, `/login`, `/academy` → 200; `/api/healthz` → `{"ok": true}`.
- Frontend bundle has **no OIDC wiring** — login is not yet connected to authentik.

### auth.deepcares.sa
- **authentik 2025.10.2 live** (wildcard `*.deepcares.sa` cert).
- OIDC provider `ksadb` well-known verified: issuer `https://auth.deepcares.sa/application/o/ksadb/`.
- No Keycloak / Auth0 anywhere. This is the single IdP for the whole design.

### ksadb.deepcares.sa  ← canonical KSADB
- Serves the KSADB Next.js app from **ms01** (`x-server-env: dev` header = wrangler dev server via the newt path).
- Health fresh: `data_as_of 2026-12-29`, `d1: ok`, `r2: empty`, `ai: missing` (local shim stack — CF free-tier constraints do **not** bind this host).
- **No edge auth enforced**: `/curate` → 200 app shell, `/oauth2/start` → 404 (no oauth2-proxy on this domain), `/api/curate/session` → `{"authed": false}`.
- Collections are **localStorage-only** (client-side) today.
- Old host `ksadb.malarawi.sa` (Cloudflare Pages) still answers 200 but is **frozen per owner** — do not deploy.

### fhrs.deepcares.sa
- FastAPI app **"FHRS 0.1.0"** + static frontend (`styles.css` / `app.js`, hash-anchor sections: discover/overview/curation).
- Public: `/healthz`, `/config`, `/api/v1/stats`, `/api/v1/samples`, `/api/v1/samples.csv`, `/api/v1/samples/{accession}`.
- Protected: `/api/v1/curation`, `/api/v1/curation/{accession}` → 401 `"curation password required"` (**shared password**).
- Curation side is GET-only — curation *work* runs through the GB10 `fhrs-curate` cron + overlays; the password gates the review queue, not writes.
- `/docs` and `/openapi.json` are **publicly exposed** (exposure decision pending).
- Runtime location (GB10 vs ms01) **unverified** — affects newt/OIDC wiring.

### Git & LLM & DNS
- Production frontend = GitHub private `alarawms/deepcares-frontend` (master = deploy source; local `~/deepcares-frontend`).
- Gitea on ms01 (`git.alarawms.com`, tailnet-only) hosts legacy repos — not the production path.
- GitHub reachable from ms01 (TLS verified; private repo needs a token).
- LLM: GB10 vLLM tailnet `100.76.129.115:11434` (qwen3.8-27b, 262K ctx) — platform AI default, reachable from ms01.
- DNS: `deepcares.sa` CF zone token lives on **GB10** (`~/cf-deepcares.env`); ms01's token cannot see that zone. `deepcares.net` = Wix DNS (legacy, do not move).

---

## 3. Decisions (owner, 2026-12-30)

1. **Separate user spaces** per platform — separate accounts, data, GitHub links, and LLM settings. One shared authentik IdP instance, one application per host. No cross-platform data sharing by default.
2. **GitHub App model** — repos are created under the **user's own GitHub account**; sync **collection metadata/manifests only** (no raw data files unless a later opt-in).
3. **Two-tier LLM** — users link their **own preferred LLM** (provider API keys) to their workspace; platform-tier AI (FHRS curation assists, KSADB embeds/semantic, DeepCARES API default) stays on the **owner's GB10**, never exposed to end users.
4. **Curate/admin = assigned only** — RBAC via authentik groups. The FHRS shared curation password and the KSADB `CURATE_USER/PASS` HMAC are **retired** in favour of per-user, group-gated identity (gives an audit trail of who curated what).
5. `ksadb.malarawi.sa` (Cloudflare Pages) is **frozen**; `ksadb.deepcares.sa` is canonical.

---

## 4. Architecture

### 4.1 Identity (authentik)

- One IdP at `auth.deepcares.sa`. **One OAuth2 provider per host**: `ksadb` (exists), `deepcares` (new), `fhrs` (new).
- **Groups** (authentik): `ksadb-users`, `ksadb-curators`, `deepcares-users`, `deepcares-admins`, `fhrs-users`, `fhrs-curators`.
- A property mapping / scope emits a **`groups` claim** in the ID token so app layers can enforce RBAC.
- Registration: per-platform email + password; optional social sources (GitHub / Google) — covers "connect to GitHub or any other service provider" at sign-in level.
- Owner pre-assigned to all admin/curator groups; 2FA required on those groups.

### 4.2 Edge auth pattern (identical on all three hosts)

- **oauth2-proxy** in front of each host on ms01 (behind traefik/nginx on the Pangolin path).
- **skip-auth-route** for the public paths (table §4.3).
- Enforced paths → redirect to authentik → return with session cookie + proxy headers (`X-Forwarded-User` / `X-Forwarded-Email`) + ID token carrying the `groups` claim.
- **App layer verifies groups** on curate/admin routes (oauth2-proxy cannot read groups itself).

### 4.3 Per-host route policy

| Host | Public (skip-auth) | Authenticated | Curator / admin |
|---|---|---|---|
| **deepcares.sa** | marketing, portal shell, academy, `/api/healthz` | `/portal` user area, `/api/me` | `deepcares-admins` → platform admin |
| **ksadb.deepcares.sa** | `/`, `/api/search`, `/api/v2/*`, `/api/health`, assets, `/api/github/webhook` | `/dashboard`, `/api/user*`, `/api/collections*`, `/api/llm*` | `/curate`, `/api/curate*` **+ `ksadb-curators`** |
| **fhrs.deepcares.sa** | `/`, `/healthz`, `/config`, `/api/v1/stats`, `/api/v1/samples*`, assets | (discovery is public — no general user space in v1) | `/curation` UI, `/api/v1/curation*` **+ `fhrs-curators`** |

### 4.4 User spaces — data

- **KSADB:** new D1 tables in the d1-shim SQLite on ms01 (preserve D1 REST shape): `user_collections`, `user_collection_items`, `github_links`, `llm_providers`. Keyed by the oauth2-proxy user (email/sub). Collections migrate from localStorage **once on first login**.
- **DeepCARES:** `platform.db` tables: `users`, `workspaces`, `github_links`, `llm_providers`, `sessions`. An **OIDC adapter** on the platform API verifies JWTs → issues its own session cookie; frontend wires `/login` to `auth.deepcares.sa`.
- **FHRS:** no general user space in v1 — discovery is public, curation is curator-only. Curation audit log records per-user actions.
- **Hard rule:** nothing leaves a user's space without an explicit user action.

### 4.5 GitHub App — repo automation

- A **GitHub App** (not an OAuth app): permissions = contents R/W on App-created repos, metadata R, webhooks.
- User installs the App on **their own account** via a guided flow; per-installation tokens stored encrypted.
- Trigger: collection create/update (KSADB) → create repo (private by default, naming `ksadb-<slug>`) → commit **metadata/manifests** (collection manifest JSON, accession lists, metadata CSV, provenance) via the API.
- Webhook receiver: `ksadb.deepcares.sa/api/github/webhook` (+ `deepcares.sa/api/github/webhook`) — skip-auth, `X-Hub-Signature-256` verified.
- **No raw data files** sync in v1.

### 4.6 BYO-LLM

- Per-workspace provider config: provider (`openai` / `anthropic` / `gemini` / `openrouter` / custom), `base_url`, `api_key` (**encrypted at rest** — Fernet; key in ms01 env / CF secret).
- Chat endpoint (KSADB + DeepCARES): RAG over the user's **own** collections (retrieval = metadata/accessions from their store), calls the user's provider with the user's key, streaming, per-user quota + rate limit.
- Platform tier unchanged: GB10 vLLM for FHRS curation assists, KSADB embeds/semantic, DeepCARES API AI default. Never exposed to end users.

---

## 5. Error handling / edge cases

- **oauth2-proxy down** → enforced paths 502; public paths unaffected. Fail **closed** on protected routes.
- **GitHub App install revoked mid-operation** → surface re-link prompt; queue repo syncs for retry (idempotent commits, no data loss).
- **Webhook replay** → signature + timestamp check; dedupe by delivery GUID.
- **LLM provider errors/timeouts** → surface per-provider; **no silent fallback** to platform GB10 unless the user opts in.
- **Collections migration conflict** (localStorage vs server) → server wins after first sync; keep a one-time export backup.
- **Group claim missing** → deny curator/admin (fail closed), log.

---

## 6. Testing / verification

- **Per-host auth:** public paths 200 anonymous; enforced paths redirect to authentik; curator paths 403 for non-curators, 200 for group members.
- **RBAC:** assign/unassign a group → access flips without redeploy.
- **GitHub:** install flow, repo creation on collection save, manifest commit diff, webhook round-trip (signature verified), revocation handling.
- **BYO-LLM:** key encryption at rest; chat over own collections only (**cross-user isolation test**); quota enforcement; provider-failure surfacing.
- **Data:** collection-migration idempotency; D1 REST shape preserved (wrangler-dev parity); no localStorage-only collections after migration.
- **E2E:** register → login → create collection → repo appears → chat over collection → curate gate (assigned vs not).

---

## 7. Build order

1. **KSADB edge auth** (oauth2-proxy + authentik `ksadb` provider enforcement) + **server-side collections** (D1 shim) — closes the `/curate` exposure.
2. **FHRS edge auth + RBAC** (retire shared curation password; `fhrs-curators` only).
3. **DeepCARES OIDC adapter** (`deepcares` provider + platform API + frontend login wiring).
4. **GitHub App** + link flow + auto-repo on collection save.
5. **BYO-LLM** settings + chat over own collections.
6. **Hardening:** webhook verification, quotas, audit logs, `/docs` + `/openapi.json` exposure decision, rate limits.

---

## 8. Verification items (before / while building)

- Where the FHRS FastAPI actually runs (**GB10 vs ms01**) → decides its newt/OIDC wiring.
- DNS zone ownership for `ksadb.` / `fhrs.` deepcares.sa records (GB10 holds the deepcares.sa CF token; ms01 cannot see that zone).
- Secret-storage split: CF secrets (if any Pages revival) vs ms01 env files (primary).
- oauth2-proxy instance placement per host (traefik on droplet vs nginx on ms01) — reconcile with ops's "oauth2-proxy fronts ksadb" statement (**not enforced on ksadb.deepcares.sa as of probe**).
- Whether authentik already has groups / a property mapping configured for the `groups` claim.
- GitHub App registration (user vs org) + webhook secret + redirect URLs (deepcares.sa zone).

---

## 9. Risks

- **ksadb.deepcares.sa currently has zero auth on `/curate`** — a live exposure until build item 1 lands. *Mitigation:* temporary IP allowlist or CF Access on `/curate` if item 1 slips.
- **ms01 is tailnet-only behind a single Pangolin droplet** — the droplet is a SPOF for all three public hosts. (Roadmap Phase B OCI addresses this; parked pending owner signup.)
- **GB10 is the platform LLM + curation backbone** — single point for the AI tier.
- **Shared authentik = single IdP** for all three hosts; compromise impacts all. *Mitigation:* 2FA on curator/admin groups, audit logs.

---

## 10. Out of scope (v1)

- Cross-platform data sharing / unified profile.
- Raw data file sync to GitHub repos.
- Copilot-style coding-assist for repos (separate later increment).
- Cross-host SSO convenience (separate accounts per platform, by decision).
- OCI / KSA VM (Phase B, parked).