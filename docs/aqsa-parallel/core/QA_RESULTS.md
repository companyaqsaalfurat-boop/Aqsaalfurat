# AQSA CORE local test evidence — 2026-10-20

**Environment:** Linux; Node v22.16.0; npm 10.9.2.
No remote repository, D1/Cloudflare, Google Drive, Windows or paid AI touched.

Commands and results:

```text
cd bot/aqsa-core
npm test       => PASS 45/45, FAIL 0
npm run check  => PASS
npm run demo   => PASS; DEMO_ONLY_NO_LIVE_ACTIONS
```

The demo performed a search, details, preliminary eligibility review,
BOQ cost estimate, document checklist, supplier search and draft-spec output
against synthetic fixtures. An intentionally synthetic quote produced a
`1,716,003 IQD` test bid estimate using source-labeled prices and explicit
cost policy inputs; it **is not a market quote, offer or bid**. Latest code
flags `synthetic_test_tender_not_quotable` and
`synthetic_price_not_market_verified`.

Compatible prior security bundle from uploaded ZIP:

```text
cd aqsa_live_security
npm test  => PASS 96/96, FAIL 0
```

The earlier bundle was extracted to a temporary folder strictly for testing,
not imported into this source package.

Migration coverage: SQLite in-memory via experimental `node:sqlite`;
`0001_core_knowledge.sql` applied twice, synthetic seed loaded, D1-shaped
reader shim exercised. **Not validated via Wrangler D1 yet.**

Blocked: actual repo checkout, shared baseline SHA and branch creation,
production-build checks, source mapper comparisons, external source
verification, real template/factory integration and all production execution.
