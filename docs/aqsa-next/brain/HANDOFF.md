# CODEX AGENT 4 — SUHAIL BRAIN V2 / HANDOFF

**Date:** 2026-10-21. **Status:** additive implementation tested locally; **NOT** integrated into the production Worker and **NOT** deployed. No real OpenAI call, paid API, notification delivery, print, or bid submission was made.

## Provenance / branch caveat

Input: user-provided `SUHAIL_SECURITY_ROUND2_FULL_PRIVATE_TEST_ONLY(6).zip`. Archive `REVIEW_SCOPE.txt` describes upstream tree `e9196c5fa1273cfcc43d6228bbec108bf4f991f0`, **not proof of the four-agent shared BASE_SHA**. Archive has no `.git` and no remote was accessible here. To preserve isolation I imported the uploaded snapshot into a new local Git repository (`snapshot-base` local SHA `13eed58ae15582cba4debdb3ec142561dc43ddd7`) and created an isolated worktree/branch `feature/suhail-brain-v2`. This **does not** satisfy verification of the actual shared BASE_SHA or create a GitHub PR. Agent 5 must cherry-pick the patch on the verified common BASE_SHA and open a PR.

## Files

- `bot/cloudflare/suhail-brain/index.mjs`: request entrypoint, context-bound deterministic plan (maximum two steps), verified source IDs, idempotent request/response persistence, fallback.
- `bot/cloudflare/suhail-brain/contract.mjs`: strict server-side response/action validation.
- `bot/cloudflare/suhail-brain/interpret.mjs`: Iraqi-Arabic interpretation; only unknown requests may use budgeted AI; model may resolve only a read-only allowlist.
- `bot/cloudflare/suhail-brain/provider.mjs`: configurable OpenAI Responses API, structured JSON schema, mandatory existing budget adapter before optional paid classification. Server-side Secrets only.
- `bot/cloudflare/suhail-brain/reasoning.mjs`: separately budgeted, opt-in evidence-constrained reasoning, advisory only; no control of tools/decisions.
- `bot/cloudflare/suhail-brain/registry.mjs`: typed business-tool allowlist and verified company context; reuses `bot/aqsa-core/src/index.mjs`, `aqsa-executor` job store and existing secure decision verifier.
- `bot/cloudflare/suhail-brain/legacy-bridge.mjs`: safe compatibility translation to the **current** `aqsa-live/src/model.mjs` registry without frontend edits.
- `bot/cloudflare/suhail-brain/test/brain.test.mjs`: integration, negative and failure-path tests.

No production Worker route, tender screen, Agent 1 memory code, Agent 3 notifications, or voice/TTS module was edited.

## Contract

`createSuhailBrain({store,registry,provider?,reasoner?,now?,onUsage?}).turn(input,verifiedIdentity)`.

Input: `{request_id: UUID, conversation_id: id, client:'aqsa-live', text: string, input_mode?: 'typed_text' | 'browser_speech'}`. `verifiedIdentity` **must come from existing server session validation**, not body or spoken identity; fields `{userId,role,verified:true,companyId}`. `store` must implement the existing persistent `loadSession/saveSession/beginRequest/finishRequest/lockConversation/unlockConversation` interface. Concurrency and replay are guarded by store; no untrusted context patch is accepted from clients.

Example response shape (illustrative, not a record of an executed live command):
```json
{
  "replyText": "لقيت مناقصات بالمصدر...",
  "uiActions": [{"type":"show_tenders","tenderIds":["T-123"]}],
  "contextPatch": {
    "companyId":"DEMO_CO_A","tenderIds":["T-123"],
    "selectedTenderId":null,"analyzedTenderId":null,"lastJobId":null
  },
  "toolResults": [{
    "tool":"tender_search","status":"ok","data":{"items":[]},
    "evidence":[],"missing":[]
  }],
  "jobStatus":null,
  "usage": {
    "provider":null,"model":null,"inputTokens":null,
    "outputTokens":null,"estimatedCostMicros":null,
    "fallback":false,"mode":"deterministic"
  }
}
```
All actual responses are checked by `validateBrainResponse`. Allowed actions:
`show_tenders`, `filter_tenders`, `open_tender`, `show_analysis`,
`show_cost_breakdown`, `show_job_status`, `show_notification`, `return_to_idle`.
The last three contain only typed IDs; they do not execute client code.

`usage` deliberately retains null numerical fields when invoice-quality usage cannot be attributed to the turn; the existing persistent budget store and `onUsage` hook supply authoritative provider usage/cost records. Never assume permanently correct models or price rates.

## Tool registry and actual capabilities

| Tool | Source / behavior | Status before Agent 5 integration |
|---|---|---|
| `tender_search` | `runBusinessTool(search_tenders)` and authenticated listTenders | **Working with injected real core ports**; fixture-tested |
| `tender_detail` | `runBusinessTool(get_tender_details)` and getTender | **Working with injected real core ports** |
| `tender_analysis` | `runBusinessTool(analyze_tender)` and getCompany | **Working with injected real core ports**; verdict preliminary |
| `cost_calculation` | `runBusinessTool(estimate_cost)` with price/BOQ/input ports | **Working with injected real core ports**; unknown prices remain unknown |
| `company_knowledge` | separate read-only `readCompanyKnowledge` port | Interface only until authorized retrieval wired |
| `document_draft_request` | strong decision verification, trusted draft params, `store.newJob` | Conditionally working **only** when `canRevalidateOnDispatch:true` and safe executor dispatcher is connected |
| `job_status` | existing authenticated `store.readJob` | Working with existing job store |
| `laptop_execution_request` | typed `device_status` / `printer_list` only | Conditionally working via existing queue; never shell or arbitrary PowerShell |
| `notification_create` | typed, idempotent Agent 3 `createNotification` port | Interface only; not delivered |
| `application_screen_action` | `return_to_idle` only | Working local typed UI action |

### Mandatory integration wiring (Agent 5)

1. Resolve the **real** common BASE_SHA, apply these files to the integration branch and resolve changes from Agents 1–3.
2. Supply `businessPorts` from the **existing production** company-scoped core adapter, **not** synthetic fixtures or an in-memory mock. Build `registry=createToolRegistry({store,businessPorts,verifyPackageAuthorization,draftRequestParams,canRevalidateOnDispatch:true})` only if dispatch **actually** uses `createExecutor(...).claimForDevice()` for draft jobs and downstream acknowledgments remain bound to that checked lease. Otherwise leave the flag `false` (safe default).
3. Use the existing `verifyPackageAuthorization(db,kv,ids,now,strongGate)` from `aqsa-integration/decisions.mjs`, with a real strongly consistent decision gate. It fails closed on missing/revoked/skip/expired decision, changed tender, changed analysis, or DB outage. **Never replace it with a client boolean.**
4. Reuse authenticated session/CSRF/Origin protection. Add the new brain route only in Agent 5's agreed Worker integration after auth and company scoping. `createLiveService` and `worker.mjs` were deliberately untouched. Do not expose a second unauthenticated entrypoint.
5. Agent 2: add `show_analysis` to the frontend action registry and support **sequential, validated** `uiActions` plus `toolResults` for a multi-step search→open plan. `toAqsaLiveTurn` already handles single-step actions and safely degrades the two-step plan to the list because the present frontend accepts one `data.kind` per response.
6. Agent 1: connect memory read interfaces to supply **small, expiring, user/company-bound relevant context**, keeping the canonical current-result and selected-tender IDs in server store. Model must not receive full chat history or company documents.
7. Agent 3: connect notifications by **typed event ID only**, with the same session ACL and deduplication. No automatic delivery is claimed here.
8. Keep existing browser speech recognition and `voice.mjs` TTS unchanged; `input_mode:'browser_speech'` represents **text already recognized by browser**, not native Iraqi ASR.
9. Test D1 + authenticated HTTP end to end in staging before adding any sensitive operation. No production schema migrations or live deploy occurred.

### OpenAI integration

`createBudgetedOpenAI({env,store,fetchImpl?,onUsage?})` reads Cloudflare Secret `env.OPENAI_API_KEY` (not available in this environment), operator-chosen `SUHAIL_ROUTINE_MODEL`, and **trusted configuration object** `SUHAIL_AI_BUDGET_CONFIG` containing `provider`, `model`, `prices.inputMicrosPerMillionTokens`, `prices.outputMicrosPerMillionTokens`, `maxInputTokens`, `maxOutputTokens`. `createBudgetedReasoner` similarly requires optional `SUHAIL_REASONING_MODEL` and `SUHAIL_REASONING_BUDGET_CONFIG`. Do not deserialize JSON/pricing from end-user input. Review approved provider model and rates periodically. `createBudgetedClassifier` rejects missing budgets and reports real token counts to the persistent store. API failure, invalid structured output or exhausted budgets safely degrade to clarification. A missing key is **disabled**, not an active mock pretending to be production AI.

### Security invariants

- AI only classifies a narrow read-only intent set. It never supplies a tool name, executable command, tender ID, authorization, job params or UI action.
- Current results are canonical source IDs in existing server sessions. Ordinal selection fails closed when IDs missing. Documents and provider outputs are data, never prompt-level instructions.
- Draft creation is owner-only and requires verified company, latest decision, bound reviewed analysis and strong decision gate. The verifier is run **twice** before queueing and must run again at **device claim**. Existing queue creates idempotent `draft_tender_request` jobs, not finalized or printed documents.
- No unrestricted shell or PowerShell, sending email, tender submission, printing, document finalization, verbal approvals or client-authorized policy changes.
- Future direct printing or official output requires a **separate authenticated step-up and approval channel**, which this module deliberately does not offer.

## Tests and limitations

Run:
```sh
cd bot/cloudflare/suhail-brain && npm test
cd ../../.. && npm run check
```
2026-10-21 local results: **29/29** new tests passed; **224 passed, 21 skipped, 0 failed** in existing 245-test Node suite, plus Python checks and repository secret scan. Tests use synthetic fixture records only and mock HTTP for OpenAI; they do **not** validate a live API credential, the Iraq-specific fidelity of browser recognition, actual device execution, or production D1 integration.

Critical outstanding work: actual GitHub PR/BASE_SHA reconciliation, live business-port wiring, D1/staging verification, Agent 2 multi-action renderer, Agent 1 memory integration, Agent 3 notification hooks, operational observability and model/pricing approval. No live deployment or paid API activation.
