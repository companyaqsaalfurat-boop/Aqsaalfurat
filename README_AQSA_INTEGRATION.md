# AQSA LIVE — safe integrated development build

Start: `npm run live:dev`, then http://127.0.0.1:4173/aqsa-live/login.html (development PIN: `DEV-ONLY`). Node >=22.16 + Python 3; no package installation needed. All development business data/device output is synthetic. No paid services, real laptop, printing or production connections.

Read `docs/aqsa-parallel/INTEGRATION_REPORT_AR.md` for verified behavior, remaining blockers, exact tests and owner approvals.

This archive contains a runnable selected-source development snapshot, NOT the full company archive or full Git history. Apply the accompanying patch to a clean full checkout at `a90aeee937cb5e07bd9f81e1bdbb63bfab2abd21` on a separate branch. Run `git apply --check` before applying. Do not deploy or replace the live Windows agent. Existing production routes stay intact; the new Worker route is disabled unless explicitly configured after review.
