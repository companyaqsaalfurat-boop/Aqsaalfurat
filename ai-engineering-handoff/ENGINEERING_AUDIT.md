# ENGINEERING_AUDIT

Branch `claude/compassionate-keller-ezcep0` @ `da31cbe722e73bd88ad56f32615fa9e454e85f8f`. Static review + executed checks only.
**Executed:** `npm run check` (node --check on bundle, 14/14 node tests, secret scan) → pass; `npm run build` → no diff (bundles reproducible).
**NOT executed / not possible:** any live Cloudflare/Google/Telegram call, PowerShell (no Windows), Python factory run, browser run, dependency audit, load testing. Anything marked *Hypothesis* has no runtime proof.
Severity reflects impact on this specific business (small firm, Telegram + Drive + a laptop that can print and run installs).

## Findings index
| ID | Sev | Title |
|---|---|---|
| F-01 | **High** | Branch with NEXUS + V2 is not on `main`; docs contradict on what deploys |
| F-02 | **High** | Owner PIN doubles as laptop credential; brute-force protection missing on agent routes |
| F-03 | **High** | `PC_KEY`/`CODEX_KEY` can silently print, write, read and spend numbers without approval |
| F-04 | **High** | Client/tender documents and conversation transcripts committed to git |
| F-05 | Medium | KV read-modify-write races on command queue / AI jobs / feed |
| F-06 | Medium | KV free-tier write quota is an availability dependency (and a DoS lever) |
| F-07 | Medium | Secrets in URLs and logs (`?tg=`, `api_key` param, `showConfig` prints key) |
| F-08 | Medium | Non-constant-time secret comparisons everywhere |
| F-09 | Medium | Shared static PINs, persisted in `localStorage`, no per-user identity/audit |
| F-10 | Medium | No real tests beyond Worker smoke tests; 80% of code untested |
| F-11 | Medium | CI doesn't run on `main` pushes; deploy path undocumented/unverified |
| F-12 | Medium | Apps Script scalability: full-sheet reads, 2 locks, 6-minute / quota limits |
| F-13 | Medium | itp.iq scraper spoofs a browser; brittle keyword-based governorate classifier |
| F-14 | Medium | Codex `AGENTS.md` overwritten by V2 upload; operating instructions lost |
| F-15 | Low | CSP gaps: `/office`, `/nexus` have none; HQ allows `unsafe-inline` scripts |
| F-16 | Low | Repo hygiene: tracked `.pyc`, stale `.gitignore`, 396 KB generated bundle in diffs |
| F-17 | Low | Outgoing letter-number allocator is file-based, not transactional |
| F-18 | Low | `winget install` allow-list includes remote-access tools |
| F-19 | Low | Laptop stores PIN and update key in plaintext config |
| F-20 | Info | Documentation drift / mixed languages / stale numbers |
| F-21 | Medium | At-most-once command delivery; heartbeat blocked by long commands |

---
## F-01 — Unmerged branch; contradictory deployment story  (High) [V]
**Evidence:** `git rev-parse main origin/main` = `70d4cd3…`; `git log` shows `8f31d3f, 9fd7977, ef52f91, e9196c5, da31cbe` (NEXUS queue, CODEX_KEY, `/office/ai`, `/office/pc`, V2 HQ, MCP) exist only on the working branch. `CLAUDE.md` says Cloudflare Workers Builds deploys `main` automatically and describes NEXUS as live at `/nexus`. `README.md`/`docs/DEPLOYMENT_AR.md`/`REVIEW_SCOPE.txt` say the live worker may be `aqsa-nexus` (not `aqsa-bot`), that auto-deploy is unverified, and Codex was told "upload only, never deploy". `AGENTS.md` (V2) says target branch `feature/nexus-command-v2`.
**Root cause:** two AI assistants (Claude sessions, Codex upload) edited docs/instructions independently; no single source of truth for environment topology.
**Impact:** Either production lacks NEXUS/V2 (docs wrong) or production already has it from some other path (then `main` isn't the source of truth). Merging V2 to `main` could auto-deploy untested-in-prod code to the live Worker, replacing `aqsa-bot`.
**Fix:** Human verifies in Cloudflare dashboard: which Worker(s) exist, which repo/branch Workers Builds tracks, bound KV id. Record result in `docs/ENVIRONMENTS.md`. Then merge via PR with required CI.
**Risks:** wrong-worker deploy; losing KV bindings (`keep_vars` keeps vars, not bindings if misnamed).
**Verify:** `/healthz` and `/office/api` responses on the target worker before/after; diff worker code (`workers_get_worker_code`) vs `bot/single/worker.js` hash (RELEASE_MANIFEST lists `bundled_worker_sha256`).

## F-02 — Owner PIN is the laptop's credential; agent routes lack lockout  (High) [V]
**Evidence:** `worker.js`: `pinOk()` (line ~236) is `request.headers.get('X-Office-Pin') === env.OFFICE_PIN`, used by `officePoll`, `officeDone`, `officeFile`, `officeStatus`, `/pc/result` POST and `/pc/args` — none call `pinGate()`. `agent.ps1` line 25: `$headers = @{ 'X-Office-Pin' = $cfg.pin }`. `install.ps1:26-28` asks for "OFFICE_PIN".
**Root cause:** one secret serves three roles: human login, laptop bearer, and result-forging key.
**Impact:** unlimited online guessing of the PIN through `/office/poll` (no 429, no Telegram alert) — a successful guess gives owner role everywhere (laptop commands via `/office/pc` still need approval for sensitive ops, but print/put/get/copy/zip/office/tender don't). Holder of the PIN can also `GET /office/poll` to steal and drain queued commands, or `POST /pc/result` to forge results (e.g. fake "approved" results seen by Claude sessions), and `GET /office/file?id=` to read queued uploads.
**Strength unknown:** PIN length/entropy [U].
**Fix:** (1) separate `LAPTOP_KEY` (long random) for agent routes, rotate OFFICE_PIN; (2) route all PIN comparisons through one `authenticate(request, role)` that applies lockout + constant-time compare; (3) require ≥12-char PIN or move web login to Cloudflare Access/WebAuthn.
**Risks:** laptop re-install needed to change its key (config.json); coordinate with `launcher` rollout; backwards-compatible window accepting both keys for one release.
**Verify:** unit test hitting `/office/poll` 11× with bad key → 429; laptop heartbeat continues with new key.

## F-03 — Session keys bypass the human-approval design for impactful "green" ops  (High) [V]
**Evidence:** `PC_OPS` (worker.js:101) executes immediately for `put, copy, get, zip, print, pdf, tender, office, mkdir…`. `Watch-PrintFolder` auto-prints anything placed in the print folder; `Watch-Jobs` auto-builds any xlsx placed in `…\طلبات` (consuming outgoing letter numbers via `factory.py commit`). `pcWho()` only distinguishes Claude/Codex by key; there is no rate limit or per-op audit besides `feed` for site-originated ops (`addFeed` only in `officePc`, not in `pcRoute`).
**Impact:** anyone holding `PC_KEY`/`CODEX_KEY` (they are set in AI session environments and, per CLAUDE.md, have been pasted into chats) can read the company archive (`get` ≤15 MB/file, `find`, `zip`), overwrite documents inside allowed roots (backup kept, but silent), push print jobs, and burn numbers/produce official-looking letters. CLAUDE.md itself says keys "were exposed in conversation".
**Fix:** treat `put/copy/zip/print/tender/office-write` as *yellow* when issued by `Codex` or when the target is under print/jobs folders; add append-only audit log (KV list + daily Telegram digest) for every `/pc/cmd`; per-key scopes (read-only vs write); key rotation runbook; expiry on keys.
**Risks:** more approvals = more friction for Harith; start with *notification* (not blocking) for green ops, block only writes into watched folders.
**Verify:** test that `/pc/cmd` writes an audit record; integration test that `put` into watched folder requires approval.

## F-04 — Client and tender documents are in git history  (High) [V]
**Evidence:** `git ls-files` ⇒ 62 `.docx`, 45 `.pdf` under `مناقصات/` and `محادثات/` (≈124 files incl. conversation transcript `نص المحادثة.md`, company letterheads, stamped (`_مختوم`) letters, authorizations such as `تخويل_موسى_نجم_عبدالله`). `.git` is 33 MB. `REVIEW_SCOPE.txt` itself says the reviewed package *excluded* these because they are sensitive, i.e. the owner knows they are.
**Impact:** privacy/commercial exposure if the repo or any token with repo scope leaks; irreversible once pushed (history). Scanner (`safety_scan.py`) cannot see binary docs or PII, so "passed" gives false comfort.
**Fix:** confirm repo is private; move business documents to Drive (already the archive of record); `git filter-repo` purge with human approval; add `.gitignore` rules + CI check that fails on `*.docx|pdf|xlsx` outside `docs/`; extend scanner for Iraqi phone/ID patterns. **High-risk action requiring human approval:** history rewrite.
**Verify:** `git ls-files | grep -E '\.(docx|pdf|xlsx)$'` empty; fresh-clone size.

## F-05 — Non-atomic KV read-modify-write  (Medium) [V code, Hypothesis impact]
**Evidence:** `enqueue`, `officePoll` (`get queue` → `put '[]'`), `approvalButton`, `pcEnqueue`, `addFeed`, `aiSave/aiRoute`, `alertNewItp` all do GET→mutate→PUT on single keys. `docs/SECURITY_AR.md` acknowledges it. Queue is also hard-capped at 20 (`slice(-20)`) so bursts silently drop the oldest command.
**Impact:** lost or duplicated laptop commands when two actors act within ~seconds (laptop polls every 5 s and drains with a separate put); lost AI jobs/feed entries. Duplicated print = wasted paper; lost approval = confusing UX.
**Fix:** move queue/jobs/feed/approvals to a **Durable Object** (single-writer, strongly consistent) or D1 with per-command rows and `UPDATE … RETURNING` claim semantics; add idempotency keys and command ack/retry with visibility timeout.
**Risks:** DO migration; keep KV for file blobs. **Verify:** concurrent-enqueue test (100 parallel) asserting zero loss.

## F-06 — KV write quota as availability risk  (Medium) [Hypothesis]
**Evidence:** every bad PIN attempt writes `bad:<ip>`; every `/office/done`, enqueue, feed update, heartbeat state change and 30-minute `itp` sync writes. Code comment in `officePoll` states "KV writes limited (1000/day free)". 
**Impact:** an attacker (or noisy usage) can exhaust daily writes; when exceeded, writes fail → heartbeat/queue/auth-lockout stop (fail mode of `pinGate` not tested).
**Fix:** confirm plan tier; use Cloudflare rate-limiting rules / Turnstile in front of auth; Durable Object counters; alert on 4xx/5xx from KV.

## F-07 — Secrets in URLs / logs  (Medium) [V]
- Worker→GAS: `GAS_URL?tg=<TG_SECRET>` (worker.js ~183) and `Setup.gs setWebhook` embeds `?tg=` — appears in Google/Cloudflare logs.
- `Bot.gs doPost` accepts `e.parameter.api_key` (query string) in addition to JSON body.
- `Setup.gs showConfig()` does `console.log('BOT_KEY=' + prop_('API_KEY'))` → persists key in Apps Script execution log.
- `Config.gs` documents rotating keys, but CLAUDE.md says BOT_KEY/PC_KEY/TELEGRAM token were pasted in chats and "should be rotated" — rotation status [U].
**Fix:** header-based secret (Apps Script cannot read headers → use a signed body field `{sig}` HMAC over body); remove query-param `api_key`; mask in `showConfig`; rotate all keys and record date.

## F-08 — Timing-unsafe comparisons  (Medium) [V]
`===` / `!==` on PIN, `TG_SECRET`, `PC_KEY`, `MCP_READ_TOKEN` (`token !== 'Bearer ' + …`), Apps Script `key !== prop_('API_KEY')`. Practical exploitability over the internet is low but trivial to fix with `crypto.subtle.timingSafeEqual` / hashed compare. *Hypothesis for exploitability.*

## F-09 — Shared PINs, localStorage, no identity  (Medium) [V]
`office.html:637-638` and `nexus.html:298` persist the PIN in `localStorage` (XSS ⇒ owner takeover; also shared device). `hq.html` uses `sessionStorage` (better). Only two roles exist; actions are not attributed to a person; manager sees tenders via shared PIN. **Fix:** Cloudflare Access (free for ≤50 users) with named identities, or WebAuthn passkeys + HttpOnly signed session cookie; role claims server-side; audit trail.

## F-10 — Testing gap  (Medium) [V]
Tests = `tests/worker.test.mjs` (98 lines, 14 cases, in-memory KV) + `tests/source.test.mjs` (regex presence checks, e.g. asserts the HTML contains a marketing string `مركز قيادة واحد`) + an optional Python browser check. **Zero** tests for: Apps Script (Bot/Search/Tenders/Storage), `agent.ps1` (784 lines, executes on a production machine), factory Python (887+ lines incl. number allocation, tafqit, wording), `bridge.py`, itp classifier (`govOf`), HTML apps. No lint/format/type-check. Coverage unmeasured.
**Fix:** see Roadmap Stage 3. Priority: unit tests for `tafqit.py` (legal amount-in-words), `govOf`, number allocation, `Allowed-Path` (Pester), Apps Script logic extracted to testable modules.

## F-11 — CI/CD gaps  (Medium) [V]
`.github/workflows/validate.yml` triggers on `pull_request` and `push` to `branches-ignore: main` — direct pushes to `main` (which per CLAUDE.md auto-deploy and which Claude sessions are told to "ارفع على main") run **no checks**. No branch protection evidence [U]. No dependabot, no CodeQL, no PowerShell/Python lint, no artifact/release tagging, no rollback automation.
**Fix:** run CI on all branches; require PR + status checks on `main`; add `wrangler deploy --dry-run`; pin actions by SHA.

## F-12 — Apps Script scalability  (Medium) [V code, Hypothesis load]
`Storage.gs` reads the entire sheet (`getDataRange().getValues()`) for each lookup/list (`findRequest_`, `listRequests_`); only two `LockService` uses; request IDs depend on lock; Script triggers budget; UrlFetch quotas; `DriveApp` search for archive is name-based (see `Search.gs`). Fine at tens of requests/day, degrades with thousands of rows. Worker fetches `tenders_list` via Apps Script with a 120 s cache.
**Fix:** index by ID (cache), append-only logs, move the hot path to D1 (see Roadmap), keep Sheets as export.

## F-13 — itp.iq integration  (Medium) [V]
`syncItp` spoofs `Origin`, `Referer`, Chrome `User-Agent` because "the platform rejects requests without a known browser" (comment). Undocumented API, may change/ block; legal/ToS status [U]. `govOf` classifies by Arabic substring order of first match (`firstGov`), e.g. "بلد" (Balad) matches many words; "الزاب" is mapped to Kirkuk; mis-bucketing affects alerts. `slice(0,600)` on `itp:seen` can re-alert old tenders if >600 active. Single-point failure is swallowed by `console.log`. **Fix:** contract test with recorded fixtures, schema validation, alert on sync failure, structured classifier tests, ask platform for official feed.

## F-14 — AGENTS.md regression  (Medium) [V]
Commit `e9196c5:AGENTS.md` (Codex operating guide: `CODEX_KEY`, `bridge.py pc …`, NEXUS `ai` workflow, forbidden actions) was replaced in `da31cbe` by an "upload-only, do not execute" brief. CLAUDE.md still says "Codex: AGENTS.md at root". Codex now has contradictory/no operating guidance. **Fix:** restore original content; move upload-only brief to `CODEX_UPLOAD_ONLY_AR.md` (already exists).

## F-15 — Content-Security-Policy  (Low) [V]
`/hq`: CSP present but `script-src 'unsafe-inline'`. `/office` and `/nexus`: no CSP, no `X-Frame-Options` on `/office`. 62 `innerHTML` sites; `hq.html` uses `esc()`; escape coverage in office/nexus **not audited**. **Fix:** nonce-based CSP, template helper that escapes by default, DOMPurify for rich content.

## F-16 — Repo hygiene  (Low) [V]
`bot/__pycache__/bridge.cpython-313.pyc` is tracked though `.gitignore` lists `__pycache__/`. `.gitignore` is otherwise reasonable. Generated 396 KB bundle committed (needed for paste-deploy but noisy). No LICENSE/CODEOWNERS/SECURITY.md/CONTRIBUTING.

## F-17 — Letter-number allocation  (Low) [V]
`factory.py next_number` reads `الرقم_التالي` from `الشركات.json` in memory, `commit()` rewrites JSON at end; two simultaneous builds (agent processes jobs one at a time, but the manual `pc tender` and `Watch-Jobs` share the loop) could duplicate numbers only if run in parallel [I]. No uniqueness check against the Sheet log. **Fix:** file lock + append-only ledger as source of truth.

## F-18 — Installable app allow-list  (Low) [V]
`$installable` in agent.ps1 includes AnyDesk, Zoom, Firefox, Chrome. Gated by owner approval, but AnyDesk = remote access foothold if the approval is socially engineered ("Claude requests install anydesk"). Consider removing.

## F-19 — Plaintext secrets on laptop  (Low) [V]
`%APPDATA%\AqsaOffice\config.json` holds `pin` and `updateKey` unencrypted (`install.ps1:105-106`). Anyone with local access can read the owner PIN (see F-02) and sign updates. Use DPAPI (`ConvertTo-SecureString`) or Windows Credential Manager; split keys per role.

## F-20 — Documentation drift  (Info) [V]
- README says V2 is "Command V2 … source-compatible"; CLAUDE.md’s Arabic operational notes are the only complete runbook and are chronological ("وضع 2026-10-xx") rather than structured.
- `package.json` version 2.0.0 vs `/mcp` serverInfo 2.0.0 vs `bot/laptop/VERSION` (separate scheme) — fine, but no release process.
- CLAUDE.md claims Code.gs published version == branch version, verified via Drive on 2026-10-11 — not re-verifiable here.
- Docs state "Chromium tests passed" (`TEST_RESULTS_AR.md`); `tests/_browser_check.py` is not wired into CI.

## F-21 — At-most-once command delivery; heartbeat tied to command execution  (Medium) [V code, Hypothesis impact]
**Evidence:** `officePoll` (worker.js) empties `queue` as soon as it returns commands; `agent.ps1` main loop (lines ~759-783) runs commands synchronously inside the same loop that sends the `?beat=1` heartbeat (`$lastBeat`), and `Fetch-File` has a 1800 s timeout.
**Impact:** if the agent crashes/restarts/loses power mid-command, that command is gone with no retry or error report; a long download/factory build (minutes) delays heartbeats beyond `OFFLINE_AFTER` (10 min) and can trigger a false "🔴 laptop offline" alert.
**Fix:** claim/ack protocol (lease + visibility timeout), separate heartbeat thread/runspace or timer, per-command status in the store.
**Verify:** chaos test killing the agent mid-job; expect redelivery exactly once with idempotency key.

## Positive findings (keep)
Allow-listed fixed ops instead of arbitrary exec (explicitly documented as intentional); backup-before-overwrite; no deletes; HMAC + SHA-256 signed updates with staged rollout and auto-rollback; Telegram secret-token check and de-dup; manager/owner role separation enforced server-side with tests; lockout for web PIN; CSV formula-injection guard in HQ; read-only MCP with Origin allow-list and size caps; deterministic generated bundles verified by CI; secret scan passes; no runtime dependencies in the web layer.
