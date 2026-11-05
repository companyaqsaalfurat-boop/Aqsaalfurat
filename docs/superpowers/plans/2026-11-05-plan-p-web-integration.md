# Plan P web integration plan

Goal: connect the existing pricing UI to server-side computation, immutable company-scoped D1 snapshots, evidence selection, internal review and downloads. Validate external source access separately without changing the core pricing modules assigned to the other implementer.

Architecture: a dedicated pricing API reuses canonical session/CSRF verification. It computes the existing local preview on the server, stores append-only versions with optimistic concurrency, and never accepts browser-computed totals. A browser adapter implements the existing pricing-feasibility UI contract. The feature remains opt-in; production migrations/deployment are separate from isolated staging validation.

Tasks:
- Write failing D1/API tests for authentication, tenant isolation, missing evidence, stale versions, concurrent mutations, recomputation, export and synthetic approval rejection.
- Implement D1 migration/store and pricing API outside bot/aqsa-core/src/pricing.
- Mount behind the existing session boundary and add the pricing page and browser adapter.
- Document actual Iraqi supplier candidates, prices/date/units and specification gaps; never mark search results as verified quotations.
- Run integration/browser/build checks, test real isolated D1 if available, and publish a review branch with access findings and handoff contract.

Boundaries: no source-key disclosure; no paid calls, external messages, official submissions, production activation, or modifications to the other implementer's pricing directory. Source access probes are reads only. Source candidates remain distinct from accepted price observations.
