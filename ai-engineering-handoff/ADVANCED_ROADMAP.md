# ADVANCED_ROADMAP

Principles: incremental, backward compatible, one Cloudflare Worker + one Apps Script keep running throughout; no big-bang rewrite; every stage ends with rollback path. Effort: S ≈ ≤1 day, M ≈ 2-5 days, L ≈ 1-3 weeks, XL ≈ >3 weeks (for one engineer/AI pair with owner approvals).
Items marked **[HUMAN]** need Harith/director approval or dashboard access an AI session doesn't have. Findings referenced as F-xx in ENGINEERING_AUDIT.md.

## STAGE 0 — Safety, data protection, ground truth  (S–M)
**Objectives:** know what is really deployed; stop the worst exposures; no feature work.
**Tasks (in order):**
1. **[HUMAN]** Cloudflare audit: list Workers (`aqsa-bot` vs `aqsa-nexus`), Workers Builds repo/branch, KV namespace, secrets present, cron. Compare live code hash to `RELEASE_MANIFEST.txt`. Write `docs/ENVIRONMENTS.md`. (F-01) — S
2. **[HUMAN]** Rotate secrets that CLAUDE.md says were exposed: Telegram token, `API_KEY`, `PC_KEY`, `OFFICE_PIN`(→ longer), `UPDATE_KEY`; record dates only. Remove query-string `api_key`; mask `showConfig`. (F-07) — S
3. Split laptop credential: add `LAPTOP_KEY` (new secret), accept both for one release, update `agent.ps1`/`install.ps1`/`launcher` via signed update; then drop owner PIN from laptop. Apply `pinGate`-style lockout + constant-time compare to *all* PIN/secret routes (single `authenticate()` helper). (F-02, F-08) — M
4. Audit log: every `/pc/cmd`, `/office/pc`, `/office/push`, approval decision → append-only record (Durable Object/D1 later; KV list interim) + daily Telegram digest. (F-03) — S
5. **[HUMAN]** Decide on document purge: confirm repo private, move `مناقصات/` & `محادثات/` out of git, then history rewrite only on explicit approval. Add CI guard for binary business docs. (F-04) — M
6. Restore Codex `AGENTS.md` (F-14), delete tracked `.pyc` (F-16) — S
**Acceptance:** documented topology; 11th bad key on `/office/poll` returns 429; no secrets in logs; audit digest arrives; repo has zero tracked docx/pdf.
**Rollback:** dual-key window; revert worker deploy to previous version; secrets rotation is forward-only (keep old values in password manager until stable).
**Metrics:** time-to-detect unauthorized command < 24 h; 0 secrets in logs.

## STAGE 1 — Stabilization & hygiene  (M)
**Objectives:** make the codebase safely changeable.
- Branch strategy: protect `main` (PR + status checks), run CI on all pushes (F-11); CODEOWNERS; SHA-pinned actions; Dependabot (Actions only).
- Merge V2/NEXUS branch to `main` **only after Stage 0 step 1**, via PR; staged deploy to a preview Worker with separate KV (`wrangler.jsonc` env `preview`).
- Lint/format: ESLint (flat config) on `worker.js` + HTML script blocks extracted to modules, `ruff` + `black` on Python, `PSScriptAnalyzer` on `.ps1`, `shellcheck` n/a. Add `.editorconfig` enforcement.
- Doc consolidation: single `docs/RUNBOOK.md` (English+Arabic summary) replacing chronological "وضع" notes in CLAUDE.md; keep CLAUDE.md for assistant behaviour rules only (language, dialect, hard rules).
**Acceptance:** CI green gate on `main`; lint clean; runbook covers deploy, rollback, key rotation, incident (laptop offline, bot silent).
**Risks:** lint churn in 2000-line HTML → use `--max-warnings` baseline then ratchet.

## STAGE 2 — Architecture modernization (modularity)  (L)
**Objectives:** split monoliths without changing behaviour.
- Source layout: `src/worker/{auth,kv,routes/*,itp,mcp,pc,ai}.ts` compiled by `wrangler`/esbuild → deterministic single bundle (drops the string-replace HTML inlining in `build.py`; HTML served via Workers Static Assets). Keep `bot/single/worker.js` as generated artifact until deploy path is proven. Migrate to TypeScript with `// @ts-check` first, strict later.
- Extract pure logic from `office.html` (2123 lines) into ES modules: API client, state store, 3D scene separate from panels; share `esc()`/API helpers between HQ/Office/NEXUS. Consolidate the three UIs into HQ V2 progressively (feature parity matrix first; keep `/office` 3D as optional "fun" route).
- Apps Script: use `clasp` + TypeScript source of truth, `clasp push` in CI to a *staging* script, manual promote to prod deployment version. Removes copy-paste deploy (CLAUDE.md "user pastes Code.gs").
- Introduce typed message contracts (JSON Schema/zod) for: command envelope, request row, itp tender, AI job, bridge API. Validate at Worker boundaries.
**Acceptance:** bundle size ≤ current; all 14 tests + new contract tests pass; zero behaviour diff on recorded fixtures.
**Rollback:** keep previous `single/worker.js` tagged; Workers versions rollback.

## STAGE 3 — Reliability, data layer, QA automation  (L–XL)
**Objectives:** fix races and gaps in F-05/F-06/F-12/F-21; raise confidence.
1. **Command bus → Durable Object (`OfficeQueue`)** or D1: ordered per-device queue, lease/ack/retry, idempotency keys, dead-letter, TTL, dedupe; laptop switches `/office/poll` → `/device/claim` + `/device/ack` (old route kept for old agents; deliver new agent via signed update). Heartbeat on separate timer. (F-05, F-21)
2. **D1 as system of record** for requests, tenders, audit, AI jobs; Sheets becomes an export/mirror for the director (Apps Script reads/writes through Worker API instead of owning state) — migrate in dual-write mode, then flip reads, then retire Sheet reads. (F-12) Backups: scheduled D1 export to R2 + weekly Drive snapshot.
3. **Files to R2** instead of KV chunks (cap 150 MB hack removed; signed URLs; lifecycle 3 d). (F-06)
4. Test pyramid: unit (Vitest + `@cloudflare/vitest-pool-workers` Miniflare for DO/D1/KV), contract tests for itp.iq fixtures and Telegram updates, Pester tests for `Allowed-Path`/update verification (extract functions to `AqsaOffice.psm1`), pytest for factory (tafqit amounts table, numbering, wording determinism, docx rendering diff via text extraction), Playwright smoke for HQ (wire existing `_browser_check.py`), mutation spot-check on auth.
5. Synthetic monitoring: cron probe of `/healthz`, itp sync freshness, laptop heartbeat, Telegram webhook `getWebhookInfo` error counters → Telegram alert.
**Acceptance:** 100 concurrent enqueues → 0 loss; kill-agent chaos test → exactly-once redelivery; coverage ≥70 % on `src/worker`, ≥60 % factory; monitors page owner within 10 min.
**Risks:** DO/D1 migration complexity → feature-flag `USE_BUS_V2`; maintain old path 2 releases.

## STAGE 4 — Product & workflow features  (L, parallelizable)
Prioritized by business value (aligned with `ملفات_المشروع/خطة الأفكار التدريجية.md` ideas 1,2,3,6,7,8):
1. **Tender decision workbench:** structured analysis record per tender (eligibility: similar work, liquidity, manufacturer authorization, certificates; money: estimated price, deductions 2.7 % tax, stamps, FAT; payment terms, penalties, duration, guarantees; contradictions) generated by a checklist template, stored in D1, one-click "send to manager" with Enter/Don't-enter buttons; decision persisted and gating package build (enforces the CLAUDE.md rule in software).
2. **Competitor price intelligence:** ingest award results → price database → bid-range suggestions (idea #1).
3. **Document guardian:** expiry calendar from `docs` command to D1 + Telegram reminders at 60/30/7 days (idea #6; partially exists as `Daily-Docs`).
4. **Weekly director report (Thursday):** auto-generated PDF/HTML from D1 (open tenders, deadlines, pipeline, expiries) (idea #8).
5. **Bid package builder v2:** web form → job JSON validation → preview (dry-run) → approval → build; versioned wording templates; PDF visual diff against previous year's package.
6. **Search upgrade:** index Drive archive metadata + OCR text of scanned itp PDFs (Workers AI/Cloudflare Vectorize or SQLite FTS5 in D1) so bot search finds content, not just names. 
**Acceptance (each):** user-story tests; director can complete flow from phone in ≤3 taps.
**Human gates:** any outbound letter/e-mail remains manual (business rule).

## STAGE 5 — Security maturity, scale, observability  (M–L)
- Identity: Cloudflare Access (SSO/OTP) in front of `/hq /office /nexus`, mapped to roles; WebAuthn for owner; remove PINs from browsers; per-user audit. (F-09)
- Strict CSP with nonces, Trusted Types where feasible, DOM sanitization pass over 62 `innerHTML` sites. (F-15)
- Secrets: Wrangler secrets only; periodic rotation job reminder; laptop DPAPI-protected credentials; per-device keys with revoke list. (F-19)
- Observability: Workers Logpush/Tail → structured JSON logs with request-id; metrics (queue depth, command latency p95, itp sync age, approval latency); error budget alerts; Sentry-compatible capture.
- Rate limiting/WAF rules; Turnstile on login.
- Multi-device: support >1 laptop (device registry) and a "print-only" kiosk role.
**Acceptance:** pen-test checklist (auth bypass, IDOR on file ids, SSRF via open_url, path traversal in Allowed-Path incl. UNC/ADS/short names) passes; MTTR dashboards live.

## STAGE 6 — Long-term excellence  (ongoing)
- Optional LLM-assist inside the system through Cloudflare AI Gateway with *owner-approved, logged, budget-capped* calls (today deliberately "no API"); human-in-the-loop remains.
- Multi-tenant company profiles (10 companies) with isolated numbering, letterheads, and approval chains.
- Disaster recovery drills (restore D1/R2/KV/Drive), documented RPO/RTO; yearly dependency review; ADRs in `docs/adr/`.
- Education: onboarding doc in Iraqi Arabic for Harith with screenshots; runbook for each failure mode.

## Dependency map
S0.1 → S0.3/S1 deploys → S2 → S3 → S4/S5. S0.2/0.4/0.5/0.6 independent. S3.1 requires S2 typed contracts + S1 CI. S4.1 requires S3.2 (D1). S5 identity can start after S1.

## High-risk changes (explicit human approval)
Git history rewrite; secret rotation; changing laptop auth/launcher (remote, one-way); Worker rename/redeploy to a different account; D1 cut-over; domain/DNS; anything touching `الشركات.json` numbering; enabling MCP token; enabling `install` of remote-access apps.
