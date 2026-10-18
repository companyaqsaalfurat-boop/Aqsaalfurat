# Execution ledger — plan docs/superpowers/plans/2026-10-18-nexus-cloud.md
Baseline: supplied ZIP SHA recorded at deployment. Native Python tests: 10 passed.
Discovery: main and 13 non-main branches reviewed in session; ccr-10a14698-vn5htg has separate tender-screen development; magical-mayer has tender studies. No merge or replacement of these branches.
Live aqsa-bot version before work: 1e5a1557-3411-46de-8ce6-9099a89468e6.
Ruling: deploy a separate aqsa-nexus Worker with read-only service binding to aqsa-bot; no replacement of bot or office. Cloudflare cannot directly execute the native SQLite/FastAPI application as supplied; adapt the MVP API with D1 and preserve native source. Cost if wrong: new cloud adapter requires later replacement/migration, no impact on legacy data.
Ruling: R2 is not enabled (API error 10042). Do not activate billing; disable cloud archive upload with explicit status. Cost if wrong: file uploads unavailable until storage activation; native app retains file processing.
Ruling: existing owner/manager PIN roles remain transitional compatibility authentication; encrypted sessions revalidate with legacy on every authenticated request. This is not OIDC or MFA. Cost if wrong: shared PIN cannot identify individual approvers; approvals stay requests and self approval is blocked.

## 2026-10-18 completed cloud adapter
- 14 cloud tests passed (12 API + 2 client authentication regressions), including revoked roles, CSRF, actual D1-compatible SQL, real exports, optional storage and manager isolation. Native 10 tests passed (one dependency deprecation warning).
- Fresh independent review fixed: legacy YYYY-MM-DD HH:mm closing dates; manual tenders for manager; private dialogs/chat cleared on authentication loss and stale responses discarded; ext count not treated as URL.
- Cloud deployment d1a3b7201850406b925e2c2b657676b6; separate D1 dadb5d3c-f0ef-45fd-ab7b-2bd6fed6aad1. Login UI and public health200/unauth bootstrap401 verified live.
- aqsa-bot still deployment 0be98c5d-41f5-4ee6-9cb9-ec478efccbae / version 1e5a1557-3411-46de-8ce6-9099a89468e6.
- Browser suite prepared but local Chromium download failed. Authenticated production test awaits user entering existing PIN outside this agent session; no credential requested in chat.
