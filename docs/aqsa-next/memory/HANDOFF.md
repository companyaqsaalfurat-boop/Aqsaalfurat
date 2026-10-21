# تسليم Memory V2 — بناء محافظ وآمن

**الحالة:** مدموج في المصدر وقابل للاختبار محلياً، **مغلق افتراضياً** على البنية الحقيقية.

## التنفيذ
- `bot/cloudflare/suhail-memory/store.mjs`: D1 preference store keyed `(company_id,user_id,preference_key)` only; supported field `default_governorate`.
- `bot/cloudflare/suhail-memory/api.mjs`: endpoint `GET/PUT/DELETE /api/aqsa/v1/suhail/memory/preference` with canonical session and CSRF checks on mutations.
- `bot/cloudflare/suhail-memory/migrations/0001_preferences_REVIEW_ONLY.sql`: staging-only migration, no automatic execution.
- `bot/cloudflare/suhail-brain/controller.mjs`: server-side read-only lookup of explicit saved default governorate **only if user didn't name a governorate**. Never an approval authority.
- Browser: save/remove selector in same Suhail tenders screen. No raw chat history, AI-generated persistent facts, or secrets.
- D1 access errors do not confirm a save/read; app displays a failure or disabled status.

## Limits
This is a secure persistent-preference foundation, not an implementation of the unavailable original Agent 1 branch:
no general personal memory extraction, document OCR/embedding, company-wide indexed knowledge, automatic summarization, or measured token savings yet.
Existing per-conversation D1 context and request idempotency remain in place.

## Configuration — only in isolated staging
1. Review and apply `migrations/0001_preferences_REVIEW_ONLY.sql` to a **new staging D1**, not live.
2. Existing canonical session, KV, D1, Origin and CSRF must be configured and tested.
3. Enable `SUHAIL_MEMORY_V2_ENABLED=1` only in staging after D1 migration.
4. Optionally enable `SUHAIL_BRAIN_V2_ENABLED=1` and `SUHAIL_ASSISTANT_V2_BRIDGE_ENABLED=1` to use preference in deterministic searches through the existing UI.
5. Test per-user tenant isolation, deletion, session expiry, CSRF failure, D1 outage and wrong-company searches.
6. Rollback: flag OFF only; don't drop the D1 table during routine rollback.

## Tests
`node --test bot/cloudflare/suhail-memory/test/*.test.mjs`
`node --test tests/suhail-v2-integration.test.mjs`
All local tests run against mocks and synthetic data; no live D1 test has been performed.
