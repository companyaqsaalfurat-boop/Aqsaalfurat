# AQSA LIVE — Builder 3/3 — CORE BUSINESS & KNOWLEDGE handoff

**Date:** 2026-10-20
**Intended repository:** `learned16/Aqsaalfurat`
**Intended branch:** `feature/aqsa-live-core`
**Shared baseline SHA:** **UNVERIFIED / NOT AVAILABLE**. This workspace had only
`AQSA_LIVE_CODEX_COMPLETE_SAFE(1).zip` (a separate isolated security increment),
not a git checkout of `learned16/Aqsaalfurat`. The public GitHub URL returned
404 and git could not reach the host. **No claim is made that this branch exists
on the source remote or matches the other builders' base.**
**Actual implementation state:** isolated additive source bundle; **not merged, not
deployed and not migrated**. Codex must determine exact baseline and compare
the real source before applying these files. Do not fabricate an SHA.

## Scope, files and ownership

All changes are additive within these paths only:

- `bot/aqsa-core/src/index.mjs` — `runBusinessTool` v1, typed response envelope.
- `src/tenders/engine.mjs` — filter, dedup, deadline, mandatory docs, structured
  eligibility, amendment conflict, history and risk flags.
- `src/costing/{decimal,engine}.mjs` — fixed-point `BigInt`, currency minor-unit
  rounding, BOQ, unit conversions, sourced FX, explicit line price selections,
  subtotal/transport/labor/overhead/contingency/profit-margin audit.
- `src/suppliers/engine.mjs` — normalized stored-record matching, possible
  duplicates, certification/contact warnings, quote caveats.
- `src/documents/engine.mjs` — draft **specs only**, template field validation,
  no official number/print/final PDF, signed package authorization port.
- `src/knowledge/{records,curation,iraqi}.mjs` — provenance validation,
  untrusted-candidate staging, guarded Iraqi intent suggestions.
- `src/adapters/{memory,d1}.mjs` — copy-safe synthetic fixture adapter and
  **read-only** D1 interface. No live crawler/provider implemented.
- `migrations/0001_core_knowledge.sql` — additive namespace, SQLite/D1 candidate,
  SQL constraints and indexes.
- `migrations/seed_synthetic.sql`, `fixtures/synthetic-data.json` — **fake records
  exclusively**, with names like `DEMO SUPPLIER`, `"fixture:synthetic-only"`.
- `knowledge/iraqi-intents-v1.json` — candidate synonyms/ambiguities, not
  executable rules.
- `test/core.test.mjs`, `scripts/demo.mjs`, `package.json`, README.

Existing Worker, frontend, Windows agent, factory, manifests, KV/D1 queue,
official documents and production settings were **not changed**.

## Discovery ledger — evidence and gaps

Observed in supplied archive (actually inspected):
- `aqsa_live_security/src/tender-rules.mjs`: conservative projector for
  governorate/sector, preliminary checklist, dedup rejection and unknown rules.
- `aqsa_live_security/src/iraqi-intents.mjs`: non-executable Iraqi intent
  suggestions, negation, selected tender held in server session.
- `aqsa_live_security/src/live-readonly.mjs`: injected source/identity and
  read-only tender interaction; no actual tender crawler.
- `INTEGRATION_CONTRACT.md`, `CODEX_APPLY.md`, `README_AR.md`, `TEST_REPORT.md`
  describe previous mock security work and require direct repo inspection.

Unverified because checkout unavailable: the **real** tender crawler, original
tender schema and feed classification rules; historical tender archives;
Google Drive/Sheets integration; real company and sister-company profiles;
`bot/laptop/factory/factory.py`, existing BOQ/costing/catalogue/numbering
modules; approved templates; actual suppliers and quotations; D1 bindings and
existing migrations. Previous handoff **reports** such files, but we have not
validated their implementations. **Do not merge duplicate engines over
existing official ones.** No external price, manufacturer, phone number,
certification or website was verified in this build.

## Business contract (v1)

```js
import {runBusinessTool,createD1ReadPorts} from './bot/aqsa-core/src/index.mjs';

// From Builder 2's existing, authenticated server-side middleware ONLY:
const context = {
  user_id: verifiedUser.stableId,
  request_id: trustedRequestId,
  company_id: trustedSelectedCompanyId  // PROPOSED additive contract field
};
const ports = createD1ReadPorts(reviewedD1Binding);
const result = await runBusinessTool({
  tool:'analyze_tender', args:{tender_id:'T-123'}, context
},ports);
```

Typed envelope:

```json
{
  "success": true,
  "data": {},
  "evidence": [],
  "requires_human_review": true,
  "error": null
}
```

On failure: `success:false`, `data:null`, `error:{code,details:{}}`; no stack,
database payload, or private document content in errors.

Supported tools EXACTLY:
`search_tenders`, `get_tender_details`, `analyze_tender`, `estimate_cost`,
`search_suppliers`, `get_document_requirements`,
`prepare_document_draft_spec`.

**Proposed contract changes for Codex review:**
1. `context.company_id` should be set only by Builder 2 from authenticated
   server-owned company selection. For company-scoped tools it is REQUIRED.
   `args.company_id` can only match it. If Builder 2 cannot provide it,
   `company_scope` error is fail-closed.
2. `ports.verifyPackageAuthorization({tender_id,company_id,user_id,request_id})`
   optional **trusted backend** callback. Only Builder 2's real approval state
   should return `{authorized:true,action:'prepare_package',company_id,tender_id}`.
   Sending `args.authorization` is explicitly rejected. No approval port =>
   `entry_and_package_authorization_required`, no ready package.
3. Optional metadata-only `ports.onMetric(event)`, event keys `schema_version`,
   `request_id`, `tool`, `result`, `paid_provider_calls_by_core`; best-effort
   callback; actual tokens, service billing and budgets belong to Builder 2.
4. Do not pass raw user ID, role, company, tender rights or approval flags
   taken from speech/browser/LLM directly. These fields are **not** independent
   authentication; middleware must verify identity/authorization and
   scope injected data ports to that session.

Minimal ports: `listTenders()`, `getTender(id)`, `getCompany(companyId)`,
`listPrices(itemIds)`, `listSuppliers()`, `listQuotes()`, `getTemplate(type,companyId)`,
`getCostInputs(tenderId)`. D1 read adapter implements these functions over
`aqsa_core_*`; memory adapter implements them with synthetic fixture data.
The factory/Windows dispatch is **not** a port of this engine.

### Response meaning

- Search/details are records from the provided source, **not live data**.
- Tender analysis is **structured preliminary only**, no legal or complex
  technical qualification decision; unknowns are flagged for selective
  interpretation. Entry decision always belongs to management.
- Costing returns a bid estimate **only if explicit selected prices, labor,
  transport and all percent parameters are available**, plus required sourced
  FX. Missing inputs => `estimated_bid_total:null`. Currency ISO limited to
  IQD/USD/EUR/TRY/GBP; 9-decimal fixed point, half-up at each line and component;
  IQD 0 and other currencies 2 minor digits. Profit margin is profit/bid,
  not markup over cost. Risk flags include synthetic input and stale prices.
  Unit conversions limited to declared compatible dimensions.
- Documents return field validation and draft preview metadata ONLY. There is
  no official numbering, print, send, submission or PDF generation.
- Intent suggestions return `executable:false`. Ambiguity and negation defer
  to human/LLM review. Conversation does not promote itself into a rule.

## Schema, provenance, privacy

Migration `0001_core_knowledge.sql` creates only:
`aqsa_core_schema_migrations`, `aqsa_core_tenders`, `aqsa_core_companies`,
`aqsa_core_prices`, `aqsa_core_suppliers`, `aqsa_core_quotes`,
`aqsa_core_templates`, `aqsa_core_cost_inputs`, `aqsa_core_knowledge_entries`.

Each main record stores source reference, UTC observed timestamp, validation
status (verified/unverified/needs_review/synthetic) and JSON payload. Indexed
metadata allows inexpensive structured lookups. Tenders have date, sector,
governorate/issuer; price items have units, spec, observation date and price
category; templates are unique per company/type; company IDs remain distinct.

**Document contents are not duplicated:** only a storage reference is intended.
Attach actual Drive IDs or document-store references via verified adapters.
All candidate AI knowledge is forced to `unverified` by
`stageKnowledgeCandidate()`, even when the untrusted source claims verified.
AI-generated text is not compiled as JS or trusted as a procedure. Keep source
snapshots, review identity, changes and provenance through a future approved
ingestion/review workflow; D1 writer/promote flow deliberately NOT activated.

Do not copy actual contracts, client phones, passport IDs, private letters,
recordings or BOQ archives into logs or LLM prompts. Results can include
supplier contact fields where authorized, so Builder 2 must enforce access
and redact as appropriate. Render all tender/LLM text as **untrusted text**.

## Tests actually executed

Environment: Node v22.16.0, Node built-in test runner, `node:sqlite`
(experimental), no npm dependencies. Commands:

```bash
cd bot/aqsa-core
npm test
npm run check
npm run demo
```

As of handoff: **45 tests passed, 0 failed**; script demo ran successfully
and produced no real actions. Tests include dedup, expiry, unreviewed and
cross-company data, mandatory documents, amendments, history, exact arithmetic,
IQD rounding and large amounts, conflicting price categories, sourced FX,
missing inputs, incompatible units, supplier contacts/certifications/quotes,
unverified signatory, template fields, Iraqi negation/ambiguity, injected
malicious tender text, company-scope confusion, contract envelope, metrics,
schema migration, synthetic seeds and D1 read adapter over local SQLite.

**Not tested:** actual Wrangler local D1, real D1 remote, Cloudflare auth,
real Google Sheets/Drive, tender websites/HTML/PDF extraction, live prices,
supplier verification, production templates, Python factory, Windows agent,
device printing, production APIs, original repo `npm run build/check`.

## Cost controls

No paid AI, OCR, market provider, crawler or D1 remote call in this bundle.
Stored queries and templates are compact; historical data should be retrieved
by ID, not sent en masse to a model. Cache source records only with explicit
freshness; hash unchanged original documents before any selective OCR;
consider selective LLM only for text marked `needs_interpretation`.
No fictitious provider unit price/budget included. Owner target **USD 20–40**
is an operational goal, **not an assured maximum**; Builder 2 centrally
meters paid usage and handles alerts/denial before paid invocation.
`onMetric` cannot infer a provider invoice.

## Codex integration order (exact, no blind patch)

1. Access source `learned16/Aqsaalfurat` with authorization; read `AGENTS.md`,
   `AQSA_LIVE.md`, current engineering docs. Agree common baseline SHA with
   Builders 1 and 2; `git fetch`, record SHA and verify branch protections.
   **STOP if base cannot be confirmed.**
2. Create `feature/aqsa-live-core` **from that agreed exact SHA** and clean
   working tree. First inspect current Worker crawler/filter, D1 migrations,
   Sheets/Drive, company identity, templates, `bot/laptop/factory/factory.py`,
   costing/BOQ/price catalog, supplier files, numbering, approvals and
   `bot/laptop/agent.ps1`. Treat the supplied ZIP as prior-work reference, not
   proof of actual source.
3. Compare modules to originals. Prefer existing company records, crawler and
   factory; remap actual tenders/companies/prices to typed core input objects.
   Do not import synthetic fixtures into production. Do NOT overwrite any
   shared file or make a second queue/agent.
4. Copy **only** `bot/aqsa-core/` and `docs/aqsa-parallel/core/HANDOFF.md`
   from this bundle. If a name/path conflicts, stop and choose additive
   paths. `git diff --stat` must show no modified production entrypoints.
5. Run package tests/demo and existing project checks. Use an isolated local
   SQLite fixture to check migrations, then existing `wrangler d1` local
   workflow AFTER reviewing real Wrangler config and migration ordering.
   Compare with existing D1 tables before considering *any* deployment.
6. Builder 2 adds a **server-authenticated** call to `runBusinessTool`; it
   supplies scoped ports with verified `context.company_id` and real business
   permissions. Add an internal-only route through existing authenticated
   orchestration, **not** a new public route. Never accept session/approval
   from voice message or request JSON. Throttle, audit and validate inputs.
7. Map actual document template IDs and output `draft_spec` to existing
   Python factory on the authorized laptop **via Builder 2 only**. Its
   current approval gate must verify document bytes/hash, signatory and job
   idempotency before any official actions. This module creates no
   finalized job, legal number or print task.
8. Wire approved source adapters (tender feed, Drive/Sheets, company docs,
   price catalog, supplier quotes). Start read-only; require citations/
   timestamps on every source. Source selectors must reject unverified
   company records. Run real-data privacy review before any LLM context.
9. Create tests that use the **real** repository stack and mapping fixtures;
   run production-equivalent build/check and authorized end-to-end tests
   in an isolated environment. Only then prepare a PR for Codex integration;
   no force push, cross-team merge or production migration without approval.

**Unimplemented by design:** production crawler/factory/Docs/Sheets writers,
human-review UI and approval signing, real-company migration, source audit
retrieval, live supplier search, price APIs, legal clause extraction, advanced
document layout, OCR, paid AI/voice and direct network access. These cannot
be claimed as complete by passing local synthetic tests.

## Safe patch review points

- `bot/cloudflare/worker.js`: Codex-only change: import from `bot/aqsa-core`
  at the correct bundling path; construct **scoped** data and approval ports
  after the original middleware; route `runBusinessTool` responses back to
  current protocol. The actual route and binding names MUST come from repo,
  not fabricated here.
- `bot/laptop/factory/factory.py`: Codex-only change if needed to accept a
  validated `draft_spec` from Builder 2. Keep the existing file factory.
- `bot/laptop/agent.ps1`: **NO CHANGE** requested.
- Shared manifests/config: Codex-only, if necessary after real build check.
- D1 migrations: Codex must choose correct migration numbering and namespace,
  explicitly approve data retention and run Wrangler **local** first.
