# AQSA CORE BUSINESS — Builder 3 (isolated)

Standalone **read-only business engines** and synthetic demo. This is **NOT**
production integration; it contains no crawler, Windows agent, Cloudflare queue,
credential, paid service, print dispatch or company data.

## Run

```bash
cd bot/aqsa-core
npm test
npm run check
npm run demo
```

Requires Node 22.16+ for the SQLite migration test (Node's `node:sqlite`
experimental feature). Runtime modules themselves need Node 20+ and no
third-party dependencies. All example records are explicitly synthetic.

## Business invocation

```js
import {readFileSync} from 'node:fs';
import {runBusinessTool,createMemoryPorts} from './src/index.mjs';
const fixture = JSON.parse(readFileSync('./fixtures/synthetic-data.json','utf8'));
const result=await runBusinessTool({
  tool:'estimate_cost',
  args:{tender_id:'T-123'},
  context:{user_id:'DEMO_USER', request_id:'DEMO_REQ', company_id:'DEMO_CO_A'}
},createMemoryPorts(fixture),{clock:()=>new Date('2026-10-20T12:00:00Z')});
console.log(result.data.estimated_bid_total); // synthetic IQD amount
```

All seven tools return `{success,data,evidence,requires_human_review,error}`.
Error codes, never remote traces or confidential content, are exposed.
`context` is trusted **only if Builder 2 verifies it** server side; this module
does not authenticate users. Do not let a browser create context scopes.

The D1 read-only adapter expects an injected Cloudflare D1 binding and a
reviewed local schema (`migrations/0001_core_knowledge.sql`); it does not
create or migrate databases. `migrations/seed_synthetic.sql` is **local-only**.

See `docs/aqsa-parallel/core/HANDOFF.md` at the bundle root for detailed
port contracts, missing integrations and exact Codex steps. For official
document actions, the module only produces a **draft specification**.
