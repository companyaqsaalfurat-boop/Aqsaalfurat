# CODEX AGENT 4 — READ-ONLY MEMORY REVIEW / AGENT 1

**2026-10-21. Review status: PROVISIONAL / AGENT 1 BRANCH NOT AVAILABLE.**

The provided ZIP contains `bot/cloudflare/aqsa-executor/{memory-store.mjs,d1-store.mjs,intents.mjs,budgeted-ai.mjs}`, current `aqsa-integration/session.mjs`, and tests. It **does not** contain the separate Agent 1 branch, commits, patch, or exported memory API. I did **not** modify any of these existing files. Conclusions below cover **only the existing baseline**, not Agent 1's independent implementation. A real Agent 1 review remains blocked until its branch/HANDOFF and exact SHA are available.

## Baseline findings by requested review area

1. **Privacy / isolation.** `MemoryStore.saveSession` (lines ~20–23) and `D1Store.saveSession` (~36–41) limit stored context to company ID, selected/analyzed tender IDs, at most 20 result IDs and latest job ID; no raw conversation transcript is kept here. Sessions are keyed by `(userId,conversationId)`; `createExecutor.turn` invalidates context after company switch. **Risk:** `MemoryStore` enforces expiration on read but does not opportunistically sweep old in-memory `sessions` entries, so local long-running development processes can retain expired metadata unnecessarily. Check Agent 1 retention/purge policy and test cross-company reads.

2. **Token efficiency.** `budgeted-ai.mjs` calls AI only for unknown intent in current executor, with `maxInputTokens/maxOutputTokens` settings and persistent reservations, rather than sending entire archives. No actual context provider/embedding pipeline from Agent 1 is visible. Recommend bounded, relevance-ranked excerpts with explicit source IDs and per-company ACL before any optional model call; never put full tender attachments in AI classification prompts.

3. **Context correctness.** Existing `parseIntent` maps `افتح الثانية` to index `1` and `createExecutor` resolves it against current `session.tenderIds`; missing IDs result in clarification. `saveSession` restricts to 20 IDs. Verify Agent 1 does not replace ordered IDs using summaries, rankings or model output. User's company switch must clear selected tenders and every memory retrieval must be company scoped.

4. **Staleness.** Session TTL defaults to 900s (15 minutes), good for short conversations. However an unchanged selected ID does not imply an unchanged tender source version. **Risk:** tender details and analysis must be re-fetched, and sensitive preparation must check version/decision immediately before dispatch. Existing `decisions.mjs` does that with `tenderVersion` and strong gate when correctly wired; Agent 1 caches must be informational only.

5. **Safe language-pattern matching.** Existing `intents.mjs` normalizes Arabic variants and blocks a broad set of negated actions. Important Iraqi phrases are explicitly mapped. Rules remain necessarily incomplete; unrecognized/ambiguous inputs should trigger clarification or budgeted read-only classification. Particularly check negation, quoted malicious snippets, compound commands and ordinal references against Agent 1's matcher.

6. **Reliability / concurrency.** Existing D1 `lockConversation` uses a 30s lease (`d1-store.mjs` ~162–169) with no visible renewal. **Risk:** a long external tool/provider call may outlive the lease, allowing another turn to interleave selection state. Require a bounded operation deadline below lease or a renewable fencing-token lock; maintain persisted request-id replay checks. `MemoryStore` does best-effort in-process locks only and is not a production multi-isolate substitute.

7. **API compatibility.** Baseline API uses `loadSession(userId,conversationId,now)`, `saveSession(userId,conversationId,data,now,ttl)` and `beginRequest/finishRequest` plus lock/unlock. Agent 4 uses these unchanged; Agent 1 should expose optional context retrieval separately instead of changing canonical tender IDs, authentication or response shape. Contract tests must cover expired context, company switch, duplicate requests and deleted/revoked records.

8. **Budget accounting.** Baseline reserves first, then records provider usage. Good fail-closed pattern if price configuration and atomic D1 budget triggers are reviewed. Never substitute estimated local cost for actual billable usage or charge unknown model rates as fixed.

## Review decision

**No sign-off for Agent 1 branch:** its actual diff and tests were inaccessible, so privacy, staleness, and API compatibility could not be independently verified for that implementation.

To finish this review, Agent 5/Agent 1 should provide the actual branch SHA, memory interface/HANDOFF, migrations, retention policy and test output. Rerun cross-user/company isolation tests, stale-result invalidation, limited retrieval prompt-injection tests, D1 concurrency tests, API-contract tests and token-budget measurements **read-only**. Do not use this preliminary note as a production security approval.
