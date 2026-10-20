# AQSA LIVE — Parallel Builder 2/3 — safe execution layer

Independent, additive Node ESM backend reference for AQSA LIVE. Contains strict REST routing, Iraqi-Arabic intent matching, role/step-up approvals, persistent D1 reference store with CAS + audit, HMAC authenticated device jobs, optional budgeted LLM fallback and a **mock_noop-only** Windows PowerShell module.

**Does not include a second frontend, second business engine, a production deployment, laptop installation, or live office processing.** Repository `learned16/Aqsaalfurat` and common base SHA are not accessible here; see full handoff.

## Run locally (Node 22)
```sh
cd bot/cloudflare/aqsa-executor
npm test
npm run demo
```
No external Node packages or paid services. Tests use Node's experimental SQLite runtime. All simulated commands are non-destructive.

## Deliverables
- This folder: isolated Executor, REST handler, mock/D1 store, auth policy, AI usage and SQL reference.
- `bot/laptop/aqsa-executor/AqsaExecutor.psm1`: signed mock-only agent poller, **not installed or tested on Windows**.
- `test/`: mock and SQLite tests (inside this folder).
- `../../../docs/aqsa-parallel/executor/HANDOFF.md`: integration contract, security blockers and limitations for Codex.

The SQL migration filename deliberately includes `REVIEW_ONLY`; do not apply as a production migration without reconciling the actual existing D1 schema.

**Verification:** local `npm test` returned 32 passed, 0 failed on 2026-10-20. Demo returned `MOCK_NOOP_ONLY`, not a generated document or a print confirmation.
