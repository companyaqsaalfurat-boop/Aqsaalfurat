# AQSA LIVE — Builder 2 / Executor handoff to Codex
**Date:** 2026-10-20
**Delivery:** isolated source + mock tests, NOT deployed.
**Repository desired:** `learned16/Aqsaalfurat`
**Intended branch:** `feature/aqsa-live-executor` — **NOT created on remote or repository checkout**.
**Base SHA:** **UNKNOWN / NOT VERIFIED**. The repository was not accessible: GitHub page returned 404 and local `git ls-remote` failed due lack of DNS access. Do NOT claim this is a patch against an actual SHA. The separate `AQSA_LIVE_CODEX_COMPLETE_SAFE(1).zip` was inspected for prior design notes, not as authoritative live source.

## Exact scope and verified facts
- **Verified locally:** Node 22 JS modules, SQLite migration executed using `node:sqlite` with D1-shaped adapter, 32/32 tests passing, harmless mock Windows protocol end-to-end on Node.
- **NOT inspected:** current `bot/cloudflare/worker.js`, AI provider API routing, voice backend, current human authentication, Telegram handlers, NEXUS coordination, production D1 schema, any current job queue or installed `bot/laptop/agent.ps1`, `launcher.ps1`, `install.ps1`, `factory/factory.py`, document templates, file allowlists, existing print/numbering flow, deployed billing settings. Prior ZIP docs claim a D1 job path exists, but current implementation unverified.
- **NOT tested:** Cloudflare Wrangler/workerd/D1 local (distinct from Node SQLite), Cloudflare remote, PowerShell on Windows, actual device connection, vendor model API, actual computer factory, real printers or official company files.
- **Never run** real print, email, supplier contact, tender submission, official numbering, factory processes or shell commands with this artifact. Windows adapter is `mock_noop` ONLY.

## Files provided (all additive; preserve isolation)
- `bot/cloudflare/aqsa-executor/validation.mjs` — strict request/operation input validation and IDs.
- `bot/cloudflare/aqsa-executor/intents.mjs` — Iraqi Arabic deterministic parsing, no side effects, guarded classifier schema.
- `bot/cloudflare/aqsa-executor/crypto.mjs` — SHA256 canonical job binding, signed device protocol.
- `bot/cloudflare/aqsa-executor/policy.mjs` — conservative action matrix and 5-minute step-up requirement.
- `bot/cloudflare/aqsa-executor/executor.mjs` — orchestration, sessions, Builder 3 tool calls, stable frontend responses.
- `bot/cloudflare/aqsa-executor/routes.mjs` — isolated request dispatcher; assumes injected real auth middleware.
- `bot/cloudflare/aqsa-executor/memory-store.mjs` — **mock-only**, process-local store, NOT production.
- `bot/cloudflare/aqsa-executor/d1-store.mjs` — D1 adapter reference; reconcile with existing job queue first.
- `bot/cloudflare/aqsa-executor/aqsa_executor_001_REVIEW_ONLY.sql` — isolated SQLite schema **NOT approved for deployment**.
- `bot/cloudflare/aqsa-executor/budgeted-ai.mjs` — owner-configured pricing and reserve/start/report accounting; no provider activated.
- `bot/laptop/aqsa-executor/AqsaExecutor.psm1` — PowerShell 5.1+ signed mock-only poller, NOT installed.
- `bot/cloudflare/aqsa-executor/test/{executor,security}.test.mjs`, `bot/cloudflare/aqsa-executor/mock/demo.mjs` — tests and mock flow.
- `bot/cloudflare/aqsa-executor/{package.json,README.md}`, `docs/aqsa-parallel/executor/HANDOFF.md`.

No changes made to `worker.js`, `agent.ps1`, existing manifests/settings, frontend, Builder 3 business engines, or generated bundles.

## Contract v1
`POST /api/aqsa/v1/assistant/turn` strictly requires:
```
{"request_id":"uuid","conversation_id":"conversation-123","text":"افحص اتصال اللابتوب","client":"aqsa-live"}
```
Response always includes `request_id`, `conversation_id`, `status`, `speech_text`, `screen`, `data`, `job`, `approval`. Status: `ok|clarification|approval_required|error`; screen: `tenders|assistant|work`. Job state: `received|approval_required|queued|running|completed|failed|offline`. The server does not trust a browser `user_id`, `role`, `approval`, operation, path, or action.

`GET /api/aqsa/v1/jobs/{job_id}` → `{job_id,state,title,result,error}` with owner/self visibility.
`GET /api/aqsa/v1/tenders` → `{items,source,requires_human_review}`, delegated to existing tender business adapter; no scraper.
`POST /api/aqsa/v1/approvals/{approval_id}/decision` → authenticated human request with `{decision:"approve"|"reject"}`. Requires independent fresh step-up and valid CSRF/Origin verification by the existing server middleware.
`POST /api/aqsa/v1/agent/{heartbeat,claim,ack,result}` → device-only signed JSON:
- claim `{}` yields job or null with `job_id`, `request_id`, `type`, `params`, `lease_token`, `lease_until`, `attempt`
- ack `{job_id,lease_token}`
- result `{job_id,lease_token,state:"completed"|"failed"|"uncertain",result:{...}}`.
All endpoints return JSON with `cache-control:no-store`.

**Compatibility refinement needed:** Web frontend must not treat a `completed` job as officially printed unless the validated concrete operation says so; the demo's result is always `MOCK_NOOP_ONLY`. Error response from middleware is `{error:"CODE"}` + non-200, whereas domain-level `turn` responses can contain `status:"error"` with HTTP 200. Coordinate with Builder 1 before freezing error handling. `get_tender_details` expects the session's explicitly selected tender. The Builder 3 `search_tenders` data adapter currently accepts `data.items` or `data.records` with `id,title`; confirm actual schema.

## Job protocol and state machine
- `assistant/turn`: verify session/CSRF server-side, validate request_id and compact text. Atomic request-id reservation, deterministic intent, optional **budgeted** model fallback, structured business tool, optional job.
- `received` is allowed by protocol but not persisted as a separate transition in this implementation; a new mock task starts `queued`, sensitive task starts `approval_required`.
- `approval_required` → `queued` only if human approving exact unexpired action and operation is explicitly enabled; otherwise `failed(OPERATION_DISABLED)`. Tender entry additionally requires analysis of the exact selected tender in the verified user's compact session. Management-only `record_decision` → `completed` on recorded authenticated decision, *without* Windows work or bid submission.
- `queued`/`offline` → `running` via single CAS claim, `running` → ack → `completed|failed`. No completion without ack and current lease token bound to device.
- `running` expiration after ack or any non-noop operation → `failed(UNCERTAIN_AFTER_LEASE)` and `uncertain=true`, never automatically retried.
- `mock_noop` without ack can be retried up to maxAttempts=2; then `failed(ATTEMPTS_EXHAUSTED)`.
- no online device for >75s → queued jobs display `offline`; returning device may claim them.
- approvals expire after TTL=300s; `expireApprovals()` marks related jobs failed. Existing `approval` record remains pending but cannot be used after expiry.
- On job status reads, stale lease sweeping marks uncertain tasks for review even if the laptop never reconnects.
- D1-backed `reviewItems(now)` surfaces orphan/pending request reservations and uncertain jobs **for human reconciliation**. Design an owner-visible alert and supervised recovery before production. There is no Cron, alert service, or recovery automation in this package.

**Exactly-once physical execution is impossible via queue alone.** For future official numbering, print and conversions, implement operation-level effect receipts, durable Windows outbox/idempotency manifest, binding to document bytes and target printer, plus a manual reconcile path after network crash. Never blindly restart a previously acknowledged side effect.

## Device authentication
Dedicated per-device secret ID separate from Hussein/Harith session credentials; backend device secret must come from Workers secret bindings and allowlist; agent secret should be stored under the intended Windows user using DPAPI (`Export-Clixml` of SecureString), not a committed config, speech text, browser token or URL.
All agent calls over HTTPS, `X-Aqsa-Device-Id`, `X-Aqsa-Timestamp`, `X-Aqsa-Nonce`, `X-Aqsa-Signature`.
Message signed with HMAC-SHA256(secret) on:
```
METHOD_UPPERCASE + "\n" + pathname + "\n" + lowercase_SHA256(raw_JSON_body_bytes) + "\n" + unix_timestamp + "\n" + nonce
```
Signature is lowercase hex. Server checks ±120 seconds clock skew, constant-time WebCrypto verification, durable unique device/nonces. D1 nonce retention cleanup uses >300s. Credential rotation, key enrollment and revoke protocol still require owner approval. Do not log signed headers/secret. Rate limits should be added at current Worker edge before routing.

## Human authorization / approvals
- `verifyHumanRequest(req,{mutation,requireCsrf})` MUST be connected to existing authenticated server session middleware and must return verified `{verified:true,userId,role,csrfVerified,stepUpVerified,stepUpAt}`. The mock resolver in tests is NOT a production resolver. **No user identity or role from request JSON or voice.**
- `owner|director` can request/approve participation decision and printing; only `owner` can authorize finalize, commit official number, send email, contact supplier, modify records, sensitive laptop actions. Policy is intentionally conservative and should be signed off by company management.
- Approval binds `action`, `job_id`, `type`, canonical `params`, TTL, verified user and trusted operation context fingerprint. D1 CAS decision is non-replayable and trigger transitions job state in same SQLite atomic statement, with audit.
- For printing: server-owned `resolveDocumentForPrint` must resolve immutable document ref, SHA256 computed from **stored actual bytes**, and allowlisted printer ID. Pending approval is not dispatch. **Print is disabled by default on both sides**.
- Browsers: prevent CSRF via session CSRF token + Origin and SameSite cookies; require recent step-up via separate signed-in flow, never spoken confirmation from shared microphone. Reject session/role claims from headers unless already established by current trusted auth middleware.

## Builder 3 interface
`ports.runBusinessTool({tool,args,context:{user_id,request_id}},ports.businessPorts)` injected by Codex. It expects `{success,data,evidence,requires_human_review,error}`. No second tender crawler, document database or cost-estimation logic implemented. Supported tool dispatch: `search_tenders`, `get_tender_details`, `analyze_tender`, `estimate_cost`, `search_suppliers`, `get_document_requirements`, `prepare_document_draft_spec`. `search_documents` requires separate **existing** authorized repository adapter `ports.searchDocuments`, otherwise clarification. Untrusted tender/document content is treated only as data; prompt injection must never create jobs or change instructions.

If `ports.resolveDraftJob` is omitted, prepare only a Builder-3-produced **draft spec**; no fake document file. If enabled later, map vetted template refs and actual factory capabilities only after reading real Python factory, using allowlisted files and atomic output staging. Agent shipped here blocks create_draft, print_document, official numbering and everything except mock_noop.

## Cost controls
- Owner provisions UTC `YYYY-MM` ledger and approved provider/model/pricing in **micro-USD** (1 USD=1,000,000 micro-USD).
- `createBudgetedClassifier` enforces `reserve → start → invoke → report`, provider not invoked if no budget row or exhausted. Estimate reserves 125% of max configured token/audio rate; unknown audio billable pricing blocks audio-capable adapter. Report includes model/provider, calls, input/output tokens, optional audio seconds, estimated microUSD and generic provider error; excludes transcripts.
- Reservations remain after call has started even if provider errors/usage is missing. This may lock remaining budget until owner reconciliation, by design. Monthly `monthTotal` includes reserved and estimated usage (not provider invoice).
- The $20–40/month goal is only a policy target; do not create accounts or charge an external provider. Need actual prices, token ceilings and monthly cap decision, plus Cloudflare resource pricing review; application counters cannot control vendor billing with certainty.

## Integration steps for Codex (not executed)
1. Authenticate access to `learned16/Aqsaalfurat`, read repo-local `AGENTS.md`, current design and `git rev-parse HEAD`. Obtain actual common baseline SHA designated by project owner and create `feature/aqsa-live-executor` from that exact SHA. **Do not fabricate the SHA**. Diff current `bot/cloudflare/worker.js`, existing D1 migrations/queue, Telegram/NEXUS routing, bot and Python factory first.
2. From the confirmed shared baseline, check out a clean local feature branch and run `git apply --check AQSA_EXECUTOR_ADDITIVE.patch` before `git apply AQSA_EXECUTOR_ADDITIVE.patch`; abort on preexisting paths/conflicts. Add only isolated files from this archive. If current D1 jobs implementation already exists (likely per earlier deliverable), **integrate orchestration into that canonical queue instead of applying this alternate schema**. Treat review-only SQL as reference for CAS, nonces, approvals, idempotency and audit.
3. Add minimal **reviewed** integration to existing Worker entrypoint:
```js
import {createExecutor} from './aqsa-executor/executor.mjs';
import {createRoutes} from './aqsa-executor/routes.mjs';
// import verified production D1 Store or adapt to EXISTING job queue
const executor = createExecutor({ store: canonicalQueueAdapter, ports: {
  runBusinessTool: existingBusinessToolBridge
}, enabledOperations: ['mock_noop'] });
const aqsa = createRoutes({ executor, store: canonicalQueueAdapter,
  verifyHumanRequest: existingSecureHumanSessionResolver,
  deviceSecrets: perDeviceServerSecretsFromEnv,
  enabledOperations: ['mock_noop'] });
// In existing fetch router, after current middleware and BEFORE unmatched 404:
// if (new URL(request.url).pathname.startsWith('/api/aqsa/v1/'))
//   return aqsa.fetch(request);
```
This is **illustration only**; actual signature, lifecycle, middleware, secrets and routing must be adapted to Worker implementation. Never export testing auth resolver.
4. Review templates/real `factory.py` and current file allowlists. Use `realpath()` parent directory containment plus stable opaque file refs; decide if a safe Python adapter can generate drafts. Until proven, leave agent mock-only and show draft spec.
5. After owner permission, validate reviewed D1 changes with `wrangler d1 ... --local` on **existing real config**; never `--remote` from this handoff. Ensure multi-worker CAS/lease tests.
6. Have owner provision dedicated device credential and confirm hardware/Windows account security. `AqsaExecutor.psm1` can only be used for an intentionally isolated harmless localhost/staging test after permission; do not install in production automatically.
7. Run canonical repository build/tests, compare schema migrations, run mocked API/agent tests; separately review legal/official approval matrix and device crash/side-effect recovery. Release/production deployment requires owner authorization.

### Minimal Windows hookup sketch
Only after inspecting current `agent.ps1` and `launcher.ps1` and owner consent:
```powershell
Import-Module "bot\laptop\aqsa-executor\AqsaExecutor.psm1"
Invoke-AqsaSafePoll -Origin "https://approved-worker-domain.example" `
  -DeviceId "approved-device-id" -SecretFile "path\to\windows-dpapi.xml"
```
This is a **protocol demonstration**, not an instruction to run on live office laptop. Never pass a generic shell command or invoke arbitrary Python.

## Local test instructions + evidence
From artifact root:
```
node --version
cd bot/cloudflare/aqsa-executor
npm test
npm run demo
```
Observed 2026-10-20 (Linux, Node v22.16.0): **32 passing, 0 failing**. `npm run demo` emitted `MOCK_NOOP_ONLY` completed job and non-sensitive audit event count. No network, no model call, no official actions. `node:sqlite` prints ExperimentalWarning. Tests are local analogs, not real Cloudflare service certification.

## Unresolved blockers and security review checklist
- Actual baseline SHA and private repo access; current Cloudflare resource bindings/possible duplicate D1 queue; current session/Telegram/NEXUS auth isolation.
- Origin CSRF/rate limit/DDOS mitigation currently delegated to trusted session middleware.
- Windows PowerShell 5.1 module has **not** been executed or code-signed on Windows; independent review required.
- Link Python factory capabilities, templates, allowlists, content SHA256, printer IDs and results on disk only after source audit; no real adapters delivered for them.
- Device key rotation/revocation, agent crash receipts and local file operation-level idempotency, OS account isolation, TLS origin pinning where appropriate.
- D1 local Wrangler and multi-Worker concurrent correctness, migration conflicts, storage/backups and audit retention policy. D1 trigger behavior must be verified against actual D1.
- Pending request recovery and uncertain-job alert triage; cleanup/expiry and scheduled maintenance resource approvals.
- Cost/provider price approvals, delayed charges, audio pricing, budget warning notifications; no claim of vendor invoice accuracy.
- Frontend error contract and request UUID lifecycle, microphone privacy, tender source mapping and untrusted text rendering.

### Shipping policy
**Never deploy, install, push, change secrets, activate model billing, print, send or submit from this package.** Codex to inspect/merge after acquiring actual baseline and signoffs.
