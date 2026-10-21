# Suhail Memory V2 — controlled foundation (staging)

Explicit, tenant-isolated D1 preference (`default_governorate`) for the authenticated Harith/Hussein user only. No raw chat retention, PIN, token, implicit LLM inference, or automatic memories.

- Migrate `migrations/0001_preferences_REVIEW_ONLY.sql` on **isolated staging only** after schema review.
- Set `SUHAIL_MEMORY_V2_ENABLED=1` only on isolated test with existing canonical session + D1. Default OFF.
- GET, PUT, DELETE `/api/aqsa/v1/suhail/memory/preference`; write uses existing Origin, cookie and CSRF protection.
- When Brain V2 is active, an explicit saved preference is used only for an *otherwise unscoped* tender search; it never authorizes an action and cannot override an explicitly supplied governorate.
- No AI memory summaries, semantic embeddings, document knowledge ingestion or automatic record promotion yet; these require review of real company-source authorization and retention policy.
- Revoke user/session or change company: memory remains scoped to user + company, no cross-account access.
