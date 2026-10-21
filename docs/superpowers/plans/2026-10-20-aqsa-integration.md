# AQSA LIVE integration plan

Goal: integrate the three supplied additive packages with the verified repository while keeping production side effects disabled.
Architecture: same-origin authenticated UI and executor routes; trusted company-scoped CORE ports; isolated development memory queue and mock device. Production uses reviewed D1 only, never memory or the legacy unsigned device protocol.
Spec: owner's final-integration request, 2026-10-20.

Constraints: no deploy, installation, paid activation, external communication or printing. Preserve original KV queue, Telegram, Google, NEXUS and virtual office. Never treat queuing as completion.

- [x] Verify actual GitHub main SHA and all supplied handoffs. Builder base SHAs are unknown; this is an additive port, not a three-branch merge.
- [x] Run original and builder baselines: 20 + 115 pass.
- [x] Add regression tests for trusted company context, document type and source metadata; watch failures; fix executor contracts.
- [x] Add same-origin signed sessions and CSRF; test unauthorized, wrong-origin and tampered cookie rejection. Keep human approval unavailable without independently verified step-up.
- [x] Mount gated assets/API in the real Worker; generate bundle via existing build procedure. Cached tender port never invokes crawler or AI.
- [x] Deliver localhost server using labeled synthetic CORE fixtures and signed mock-device workflow. Test real UI HTTP adapter against actual executor/CORE.
- [x] Verify offline, duplicates, retries, approval gates, budgets and original routes. Record hardware and production blockers.
- [x] Generate diff and local commits rooted at verified main; package development source, evidence and exact release instructions.

Review focus: company changes in conversations; draft metadata without actual file creation; untrusted source text; request replay; static asset/session cache isolation.

Ruling: execute inline as explicitly requested; do not stop at plan approval. Git object database is partial: verified commit/tree restored from authenticated API, selected original blobs verified by SHA; unavailable unrelated files remain untouched in index. Patch delivery applies to full checkout at verified SHA. No invented common builder baseline.

Final review: independent reviewer identified single-file compatibility regression; fixed with isolated standalone import test (RED→GREEN). Added company-context isolation regression. Root cause of transient session regression: stores stripped new companyId; both memory and D1 serializers now preserve it.
Ruling: no live KV-to-signed-agent adapter enabled — original queue has different guarantees; leaving production operations disabled avoids bypassing Telegram approvals. Concurrent conversation serialization and screen privacy expiry remain production blockers. Browser verification unavailable because Chromium binary is absent.
