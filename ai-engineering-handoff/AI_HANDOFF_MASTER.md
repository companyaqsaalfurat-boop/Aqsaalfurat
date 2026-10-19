# AI_HANDOFF_MASTER — standalone context for an LLM with no repo access

Source: GitHub `learned16/Aqsaalfurat`, branch `claude/compassionate-keller-ezcep0`, commit `da31cbe722e73bd88ad56f32615fa9e454e85f8f` (2026-10-19). `main`=`70d4cd34e69583577fa3944ddfb52b84a36ca70d` (5 commits older). Labels: **[V]** verified in source, **[I]** inferred, **[U]** unknown. Detailed companions: PROJECT_CONTEXT, ARCHITECTURE_MAP, ENGINEERING_AUDIT, ADVANCED_ROADMAP, NEXT_AI_INSTRUCTIONS.

## 1. Mission & maturity
Private operations platform for **شركة أقصى الفرات** (Aqsa Alfurat), a Kirkuk, Iraq grade-5 contractor (director Hussein Hamoud Abd; operator "Harith" — Iraqi Arabic, mobile, terse, typo-heavy). Goal: find public tenders, decide enter/don't-enter, generate Arabic bid packages for the company and 9 sister companies, archive in Google Drive, print on an office EPSON, get the director's approval via Telegram. Built in ~10 days (50 commits) mostly by AI sessions; actively used in production by 1–3 humans. Maturity: **working MVP with strong pragmatic safeguards but weak auth, no data layer, minimal tests, ambiguous deploy topology.**

## 2. Stack
- Cloudflare Worker (plain ES modules JS, no deps, compat date 2025-01-01) + KV `OFFICE_KV` + Cache API + cron `*/5`; Node ≥20 only for tests; Python 3 stdlib build scripts.
- Google Apps Script (V8, ~2,000 lines across 13 `.gs`) + Sheets + Drive + CacheService/LockService.
- Laptop: Windows PowerShell 5 agent (784 lines) + Python (python-docx, openpyxl, python-pptx) factory; winget; COM automation for Word/Excel/PowerPoint→PDF; SumatraPDF; Google Drive for Desktop (`G:\My Drive\`).
- Frontends: three hand-written single-file HTML apps (HQ 249 ln, Office 2123 ln with custom 3D scene, NEXUS 789 ln), Arabic RTL, vanilla JS.
- CI: GitHub Actions `validate.yml` (Node 22, Python 3.12) on PRs and non-main pushes.

## 3. Architecture (one paragraph + wiring)
Telegram → Worker (verifies secret, returns 200, forwards async to Apps Script `?tg=SECRET`). Apps Script owns bot state machine, Sheets request queue, Drive search, manager buttons. Worker also: PIN-gated web consoles, KV command queue the laptop polls every 5 s, itp.iq tender scraper (30-min cache, Telegram digest), AI task queue for Claude/Codex/ChatGPT (no paid APIs; humans trigger sessions that use `bridge.py`), read-only MCP. Laptop executes only fixed ops inside allow-listed folders; sensitive ops need Telegram ✅ from owner; updates are HMAC-signed with auto-rollback.
Auth tokens: `X-Office-Pin` (owner|manager), `X-Bot-Secret`(=TG_SECRET), `X-PC-Key` (PC_KEY→Claude, CODEX_KEY→Codex), Apps Script `api_key`, MCP `Bearer MCP_READ_TOKEN`, Telegram secret header.

## 4. Feature inventory
**Implemented [V/I]:** Telegram request intake (tender/apology/receipt/free request with attachments), staff roles & watchers, owner admin commands (/add /remove /manager /watch /say /admin), Drive archive search/browse, daily tender brief (07:50 trigger), manager approve/reject/print flow, laptop commands (print, test page, text popup, lock/sleep/restart/shutdown, docs-expiry check, status), chunked uploads to 150 MB, itp.iq sync with governorate classification (Kirkuk, Nineveh, Salah al-Din, Baghdad, «المتبقي» for others incl. Anbar) and new-tender alerts, 3D virtual office + HQ + NEXUS consoles, AI job bridge with `aqsa` action blocks, Claude/Codex laptop library (roots/ls/find/get/put/mkdir/copy/pdf/print/tender/check/docs/status/printers/zip/log/office[21 sub-ops]) and approval-gated ops (install, default_printer, clear_queue, close_word, screenshot, wake_time, open_url, update), tender factory (letters on company template, price tables, Arabic amount-in-words, numbering, archive logging), offline/online laptop alerts, remote signed updates with rollback, read-only MCP (3 tools).
**Partial / pending [V from docs]:** Epson Connect e-mail printing abandoned (laptop printing used instead); Codex key setup pending owner action; MCP disabled until token set; auto-deploy of `main` claimed but unverified; Drive/Docs/Sheets connectors not available to scheduled sessions (hourly request-processing and morning routines **paused** 2026-10-11 / 2026-10-18).
**Planned (idea file, not built):** competitor price database, price alerts (steel/copper/aluminium/USD), virtual night-shift tender dept, virtual analysis committee, manufacturer-language procurement letters, mobile director dashboard, weekly Thursday report, company identity site.
**Known gaps/defects:** see §8.

## 5. Critical files
| File | Why it matters |
|---|---|
| `bot/cloudflare/worker.js` (984 ln) | All server logic, auth, KV schema, itp scraper, MCP. **Edit this, then run `python3 bot/cloudflare/build.py`; never hand-edit `bot/single/worker.js`.** |
| `bot/cloudflare/{hq,office,nexus}.html` | UIs inlined into the bundle |
| `bot/apps-script/*.gs` → `bot/build.py` → `bot/single/Code.gs` | Bot; deployment is manual paste + "New version" |
| `bot/laptop/agent.ps1`, `launcher.ps1`, `install.ps1` | Code that runs on the business laptop; changes ship via signed `pc update` after owner approval |
| `bot/laptop/factory/factory.py` & helpers | Bid package generation, numbering — money/legal-sensitive |
| `bot/bridge.py` | CLI used by AI sessions (env: BOT_URL, BOT_KEY, PC_KEY|CODEX_KEY, UPDATE_KEY) |
| `wrangler.jsonc` | Worker name `aqsa-bot`, KV id, cron; **don't rename** (live identity unverified) |
| `CLAUDE.md` (Arabic, chronological) | Behavioural rules & ops history; **hard rules**: analyse before building; no bids/registrations/e-mails; don't print secrets; no model name in commits; answer Harith in short Iraqi Arabic |
| `tests/worker.test.mjs`, `scripts/safety_scan.py`, `.github/workflows/validate.yml` | Quality gate |
| `ملفات_المشروع/*`, `مهارات/*` | Work log, archive index, ideas, Claude skills for tender packages / apologies / letterheads / register |

## 6. Constraints
- Cloudflare free-tier assumptions: KV write ≈1000/day [from code comment], KV value 25 MB, Worker CPU limits; Apps Script 6-min execution, UrlFetch/Drive quotas.
- No arbitrary-code execution on the laptop — **intentional policy**; new capability = new fixed op.
- Business-process constraints: decision-before-package; manager approval before printing; outgoing letter numbers must not collide (`الرقم_التالي` in laptop JSON; ~233 next as of 2026-10-17 [U: live]).
- Secrets only in Wrangler/Script Properties/env; never in repo, commits or chat.
- Arabic RTL everywhere; Iraqi dialect for operator communication; documents in formal Arabic.
- Windows paths with Arabic names; Drive for Desktop may mount late.
- Generated bundle must stay reproducible (CI diff check).

## 7. Existing work / progress
Latest commits: V2 "Command V2" HQ + MCP + CI + docs (Harith/Codex upload, 2026-10-19); NEXUS AI bridge + CODEX_KEY (10-18); main chat archive & finished packages (10-17: LMD-12/13/16, Almarmar 3-2026, apology letters). Tender decisions on record: LMD-12/2026 → **don't enter** (similar-work 1.33 bn, liquidity 2.65 bn requirements); Kirkuk electricity 1/2026 priced (676,519,000 IQD, −2.4 % vs estimate, ±20 % band), package not built.

## 8. Limitations & technical debt (ranked; ids in ENGINEERING_AUDIT)
1 F-01 unmerged branch/ambiguous deploy · 2 F-02 PIN reused as laptop credential, no lockout on agent routes · 3 F-03 session keys bypass approval for write/print/read ops, no audit log · 4 F-04 client docs in git · 5 F-05/F-21 non-atomic KV queue, at-most-once delivery, heartbeat blocked by long commands · 6 F-07/F-08 secrets in URLs/logs, timing-unsafe compares · 7 F-10 untested Apps Script/PowerShell/Python · 8 F-11 CI skips `main` · 9 F-12 Sheets as DB · 10 F-13 fragile itp.iq scraper/classifier · 11 F-09/F-15 localStorage PIN, weak CSP · 12 F-14 AGENTS.md regression.

## 9. Most promising upgrades (evidence-linked)
- Durable Object/D1 command bus + audit trail (fixes F-03/F-05/F-21 in one move).
- Software-enforced "decide before build" workflow with structured tender analysis (business rule currently only in prose, `CLAUDE.md`).
- Cloudflare Access + named identities (replaces shared PINs).
- `clasp`+TypeScript for Apps Script; modular TS Worker; Vitest/Pester/pytest suites.
- R2 for files; OCR+FTS search over archive; weekly director report; document-expiry reminders.

## 10. Do NOT assume
- Live Cloudflare worker name/account/branch (`aqsa-bot` vs `aqsa-nexus`) or that `main` auto-deploys.
- That live Apps Script equals `Code.gs` in repo (last verified 2026-10-11 by prior session).
- Contents of Sheets, KV, Drive, laptop JSON registers (none are in the repo).
- PIN/key strength, whether leaked keys were rotated, whether repo is private.
- That itp.iq's API is stable/permitted; that Telegram webhook (vs polling) is active.
- That the laptop is online, or its Windows/PowerShell/Python versions.
- Any metric (performance, uptime, usage) — none were measured.
- Escaping completeness in `office.html`/`nexus.html` (not audited).

## 11. Suggested implementation order
Stage 0 (verify topology, rotate secrets, split laptop key, audit log, restore AGENTS.md, docs-in-git decision) → Stage 1 (branch protection, CI on main, lint, runbook, merge V2 via PR to preview) → Stage 2 (modular TS worker, clasp) → Stage 3 (DO/D1 bus, R2, tests, monitors) → Stage 4 (decision workbench first) → Stage 5 (Access, CSP, observability) → Stage 6.

## 12. Short excerpts (for orientation)
```js
// bot/cloudflare/worker.js — laptop auth has no lockout (F-02)
function pinOk(request, env) { return !!env.OFFICE_PIN && request.headers.get('X-Office-Pin') === env.OFFICE_PIN; }
// officePoll: drains queue before the laptop has executed anything (F-21)
const cmds = JSON.parse(raw || '[]'); if (cmds.length) await env.OFFICE_KV.put('queue', '[]');
```
```powershell
# bot/laptop/agent.ps1 — poll loop executes commands inline, then heartbeats on next iteration
foreach ($c in $r.cmds) { try { Run-Command $c } catch { ... } }
```
```js
// worker.js PC_OPS: executed without approval for any holder of PC_KEY/CODEX_KEY
const PC_OPS = ['roots','ls','find','get','put','mkdir','copy','pdf','print','tender','check','docs','status','printers','zip','log','office'];
```
