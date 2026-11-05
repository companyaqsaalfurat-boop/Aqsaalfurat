# Plan P — Agent 1 P1 Price Ledger (isolated, v1)

**Scope:** source registry, immutable price observation versions, searching, audit and local persistent storage.
This module is **not** a tender calculator or Iraqi market-price provider. No endpoints, UI, D1 migrations, production settings, external integrations, or automatic final approval are wired here. All numbers in automated tests are disposable test inputs, not market observations.

## Runtime / import

- Node 20+ ESM; no added packages.
- `import {createPriceLedger,createMemoryLedgerStore,createFileLedgerStore} from './src/pricing/ledger/index.mjs';`
- Integrator must enforce `SUHAIL_PRICE_ENGINE_ENABLED=0` by default and authenticate the user **on the server** before constructing `actor`. `authorize` denies all operations by default.
- Do **not** use filesystem store inside stateless Cloudflare Workers; select D1 storage/migrations and transaction/CAS logic only after integration review.

```js
import {createPriceLedger,createMemoryLedgerStore} from './src/pricing/ledger/index.mjs';

// TEST-ONLY sample. No external prices, permits or credentials.
const ledger=createPriceLedger({
  store:createMemoryLedgerStore(),
  authorize:async (trustedServerActor,operation) =>
    trustedServerActor.id==='TEST_REVIEWER' &&
    ['write_source','write_observation','review_observation',
     'read_observation','read_source','search_observations','read_audit'].includes(operation),
  clock:()=>new Date('2026-11-05T12:00:00Z'),
});
const actor={id:'TEST_REVIEWER'}; // MUST come from authenticated server context, not request body
await ledger.registerSource(actor,{
  id:'TEST_SOURCE',kind:'synthetic_fixture',title:'TEST ONLY',
  evidence:{kind:'synthetic_fixture',reference:'TEST_ONLY'}
});
await ledger.addObservation(actor,{
  id:'TEST_OBS',boq_id_or_catalog_id:'TEST_ITEM',source_id:'TEST_SOURCE',
  source_version:'v1',amount:'123',currency:'IQD',price_unit:'pcs',
  price_kind:'supply',geography:'TEST_PLACE',observed_at:'2026-11-05',
  specification:'TEST synthetic equipment',specification_match:'unknown',
  condition_flags:[],is_estimate:false,validation_status:'synthetic',
  evidence:{kind:'synthetic_fixture',reference:'TEST_ONLY'},
});
const records=await ledger.searchObservations(actor,{boq_id_or_catalog_id:'TEST_ITEM'});
```

## Public methods / permissions

| Function | Returns | Authorizer operation |
|---|---|---|
| `registerSource(actor,source)` | `{created,source}`; same ID+payload idempotent | `write_source` |
| `addObservation(actor,observation)` | `{created,observation}`; source+version+item dedup | `write_observation`; also `review_observation` when `verified` |
| `reviseObservation(actor,id,patch,{expectedVersion,reason})` | new snapshot; no deleting earlier notes/history | `write_observation`; also `review_observation` when previous/new verified |
| `approveForInternalUse(actor,id,{expectedVersion,reason})` | new version, `approved_for_internal_use` **only internal** | `review_observation` |
| `getObservation(actor,id)` | latest snapshot or `null` | `read_observation` |
| `getHistory(actor,id)` | all snapshots from oldest to newest | `read_observation` |
| `getSource(actor,id)` | source or `null` | `read_source` |
| `searchObservations(actor,{boq_id_or_catalog_id,source_id,currency,validation_status,status,geography,price_kind,text,limit})` | latest snapshots, stable sort, max 100 | `search_observations` |
| `getAudit(actor,{since,limit})` | SHA-256 chained audit events (max 500 per call) | `read_audit` |

`createMemoryLedgerStore()` is test-only. `createFileLedgerStore('/secure/private/path/ledger.json')` uses atomic rename, local lock file, 0600 new files, optimistic revision check, full revision history and SHA-256 integrity validation. The JSON file is **not** a cross-region transactional database, backup service, or tamper-proof signature. A stale `.lock` after a process crash requires operator intervention and lock ownership review, not blind removal.

## Observation input contract (P1)

Required base fields: `id`, `boq_id_or_catalog_id`, `amount` (positive **decimal string**, up to 6 fraction digits), `currency` (`IQD|USD|EUR|TRY|GBP`), `price_unit` (unconverted literal), `source_id`, `source_version` (source document revision), `price_kind` (`supply|execution|supply_and_install|labor|rental|other`), `geography`, `observed_at` (`YYYY-MM-DD`), `specification`, `specification_match` (`exact|partial|unknown|mismatch`), `condition_flags` (array), `is_estimate` (boolean), `validation_status` (`verified|estimate|synthetic`), `evidence:{kind,reference,page?,excerpt?}`.

Optional fields: `brand`, `model`, `size`, `note`, `status` (`draft` default; `insufficient_evidence|priced_pending_review` allowed). The implementation owns `version`, `created_at`, `updated_at`, `notes[]`, `ingest_fingerprint`. Do **not** pass generated fields into ingest. `reviewed_at` and `reviewed_by` **must** accompany `verified` and match the authenticated reviewer on first insert; for nonverified they must be null/omitted. `synthetic` requires a registered `synthetic_fixture` source and synthetic evidence. A foreign source requires `foreign` and `needs_local_landed_cost` flags; it cannot be approved as a local priced decision.

Use **separate source/version IDs** for distinct documents/revisions. A repeated exact source+version+catalog item is idempotent; different contents with the same key fail with `source_revision_conflict`. This deliberately does not merge conflicting notes silently. A new note is appended through `reviseObservation`, requiring `reason` and `expectedVersion`; old notes survive on earlier snapshots.

**P0 safety:** `../legacy/guard.mjs` rejects `legacy_not_verified`, `lmd_reference_prices.json`, `lmd_tender.py`, and proportional bid target allocation. Historical LMD reference figures and a note around 23,000 IQD cannot be treated as universal market quotes without exact spec, source, date, geography, evidence and review. This module never takes a target tender total, performs unit conversions, FX conversion, automatic price estimation, bid generation, or final tender submission.

## Mapping for Agents 2 / 3

- Agent 2 BOQ/search can read only `searchObservations` or `getObservation` (after server permissions); preserve original unit, source reference, exact specification, local geography, date, `validation_status` and `status`. Do not automatically turn a search result into an authoritative quote.
- Agent 3 estimate/review must independently check technical match, units, FX record, costs of freight, source sufficiency and outliers. It must not trust `approved_for_internal_use` as a final bid decision or treat `null` as zero.
- Agent 4 export must not automatically print or submit any generated prices. Integrator owns routes, ACL, D1 migrations and global feature flag.

No real sources, market data or evidence are bundled with this module. Unit tests exercise simulated review branching, not actual verification of Iraqi prices.
