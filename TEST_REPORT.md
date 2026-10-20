# QA report — isolated AQSA LIVE security increment

Run date: 2026-10-20. Repository branch source was reconstructed from PR #2 head `1050cbac95dad00f60fa9d2039ab72d3d966d80f`; GitHub branch was re-read before preparing the development commit. No production services were contacted.

## Verification repeated in this environment

Environment: Linux, Node.js v24.19.0, npm 10.9.2, Python available in the workspace.

- `aqsa_live_security`: `npm test` — 96 passing, 0 failing.
- `aqsa_live_security`: `npm run demo` — exit 0; mock-only noop and synthetic read-only tender sample.
- Existing repo before adding this isolated package to `check`: `npm run build`, `npm run check` (94 Node +127 Python), `npm run test:jobs:e2e` (1), and `python3 -m py_compile bot/laptop/factory/*.py` passed.
- After wiring `test:aqsa-security` into root `npm run check`, final check passed: 190 Node tests total (96 isolated package + 94 repository) and 127 Python tests; the source safety scan passed. The separate HTTP noop e2e test and Python compile also passed.
- The GitHub workflow uses Node 22. The package requires Node >=22.13 for `node:sqlite`.

The migration is only loaded into ephemeral local SQLite test databases. It is not registered in Wrangler, and no remote D1 migration or paid service is configured.

## Coverage

Canonical payload hashing; strict schemas; approval binding, identity/role checks and step-up freshness; idempotency and replay; noop lease/ack/result constraints; Iraqi Arabic intent suggestions and session references; read-only tender filtering/projection and missing-data handling; budget scenario estimates, atomic reservation and fail-closed pricing; hostile or invalid input.

## Integration limits

This is a candidate module, not live authentication or dispatch. The repository already has a separate D1 noop job protocol and a LIVE read-only intent path. This package is deliberately kept in its own namespace; its `aqsa_sec_noop_outbox` must not become a second production queue. The review's next step is to adapt approval and budget controls to the existing Worker/job schema, only after verifying real session middleware and D1 compatibility. No API endpoint imports these modules.

Not validated: deployed Cloudflare D1 semantics, authenticated owner/director sessions, actual microphone/STT/TTS provider, low-resource target laptop, Windows agent, Epson printer, official documents, real tender source adapter, supplier price sources, or provider invoices. No install, deploy, live device action, print, official document, or paid provider call occurred.
