# NEXT_AI_INSTRUCTIONS

You (the next AI) have **no repository access**. Use the five companion documents as ground truth, flagging anything marked [U]/[I] as an assumption to confirm. Your output: **a detailed, execution-ready engineering prompt** for an AI agent that *does* have repo + shell access to `learned16/Aqsaalfurat`. Do not write code yourself.

## Objectives for the prompt you create
1. **Gate 0 (verification before change):** the executor must first (a) read `CLAUDE.md`, `AGENTS.md`, `docs/*`, (b) run `npm run check && npm run build && git diff --exit-code`, (c) produce `docs/ENVIRONMENTS.md` by asking the human to supply Cloudflare/Apps Script facts (Worker name, build branch, KV id, secrets list) — it must not guess or deploy.
2. Execute Stages 0→3 of `ADVANCED_ROADMAP.md` as small PRs, each with: file list, test additions, rollback note. Start with: restore `AGENTS.md` (F-14); central `authenticate()` with lockout + constant-time compare (F-02/F-08); `LAPTOP_KEY` dual-key window; audit log for `/pc/cmd` & approvals (F-03); remove `?api_key`, mask `showConfig` (F-07); CI on all branches (F-11).
3. Then design (not just describe) the Durable Object command bus with claim/ack/lease/idempotency and the migration plan (dual-write → flip → retire), including the new laptop agent protocol delivered through the existing signed-update mechanism.
4. Specify test suites to create (Vitest+Miniflare, Pester, pytest, Playwright), with concrete first cases: `tafqit` amount table, `govOf` misclassification fixtures (e.g. «بلد», «الزاب»), numbering collision, `Allowed-Path` traversal (`..`, UNC, 8.3 names, alternate data streams), update-signature tamper, 100-way concurrent enqueue.
5. Include Stage 4 item 1 (tender decision workbench) as a fully specified feature: data model, API, Telegram UX (Arabic strings, Iraqi register), gating of package builds, acceptance tests.

## Constraints the prompt must carry
- **Never** print/commit secrets; use names only. **Never** add a model name to commits/PR text. Commit messages may be Arabic or English, concise.
- **Do not** auto-deploy, rename the Worker (`aqsa-bot`), change KV binding, touch DNS, push to `main`, rewrite git history, rotate keys, or send Telegram/e-mail/bids — each requires explicit human approval; list them as "STOP and ask".
- Business rules to preserve: decide-before-build; no autonomous outbound communications; no arbitrary command execution on the laptop (add fixed ops only); backups before overwrite; never delete user files.
- Keep generated artifacts reproducible: edit `bot/cloudflare/*` or `bot/apps-script/*`, then `npm run build`; never hand-edit `bot/single/*`.
- Backward compatibility: old laptop agents (v1.x) must keep working for ≥2 releases; routes `/office/poll`, `/office/done`, `/office/file`, `/pc/*` keep behaving.
- Language: user-visible Arabic strings stay Arabic RTL; operator replies in short Iraqi Arabic; code comments follow surrounding style (Arabic+English mix).
- Windows-specific work (PowerShell/COM) cannot be run in Linux CI: require Pester unit tests on extracted pure functions plus a manual verification checklist for the owner.

## Questions the prompt must make the executor ask the human (answers unknown to me)
1. Which Cloudflare Worker/account serves `aqsa-bot.companyaqsaalfurat.workers.dev` and what does Workers Builds track?
2. Has any exposed secret (Telegram token, BOT_KEY, PC_KEY, OFFICE_PIN, UPDATE_KEY) been rotated? Is the GitHub repo private?
3. KV plan/limits and observed write volume; is the Telegram webhook or polling mode active?
4. May business documents be purged from git history (and where should they live)?
5. Number of humans needing access (for Access/SSO design) and whether a second laptop is planned.
6. Is itp.iq scraping acceptable, or is there an official feed?

## Quality bar for the prompt you produce
Project-specific (cite file paths/symbols from the audit), staged with acceptance criteria and rollback per stage, explicit "stop and ask" gates, measurable success indicators (e.g. 0 lost commands in 100-way concurrency test; 429 on 11th bad credential; CI required on `main`), and a final deliverable list (PR per task, `docs/RUNBOOK.md`, ADRs). Reject generic advice such as "add tests" or "improve security" without naming the exact file and test.
