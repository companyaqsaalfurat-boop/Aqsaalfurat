# AQSA LIVE — Builder 1 → Codex handoff

## Provenance and baseline

**Target repo:** `learned16/Aqsaalfurat`.

**Requested base Git SHA:** **NOT VERIFIED / NOT AVAILABLE**. The user-provided `AQSA_LIVE_CODEX_COMPLETE_SAFE(1).zip` has an isolated `aqsa_live_security` increment and patch, not the actual repository checkout or `.git`. Git access to the named GitHub repository was unavailable from this environment. **Do not treat a locally initialized staging commit as the shared baseline.** Codex must determine the owner-designated baseline SHA from a clean authenticated checkout before integrating these additions.

**Branch requested:** `feature/aqsa-live-ui`. A **local staging** branch may be created with this name to package the deliverable. It is not a branch of the remote repository and cannot be merged directly without reconciling its ancestry with the actual shared base.

**No remote push, deploy, Cloudflare change, PR, payment, browser service subscription or production secret operation was performed.**

## Source investigation and preservation

Reviewed archive manifest, patch and documentation. The archive contains `aqsa_live_security/src/iraqi-intents.mjs`, `live-readonly.mjs`, `tender-rules.mjs` and unit tests. These are **not** the real original scrolling frontend, existing audio pipeline or identity/session integration. The archived `CODEX_APPLY.md` mentions `young-mode-6822` but does not include its source path. Direct repository checkout was not possible. **Real ticker source, live data mapping, original voice provider, STT/TTS streaming mode, exact costs and integration route remain unverified.**

Preservation method: all source deliverables live only under `bot/cloudflare/aqsa-live/`; docs under `docs/aqsa-parallel/ui/`. No pre-existing repo file, Worker, PowerShell, Python laptop agent, shared manifest, generated bundle, route, virtual 3D office or production config was changed. Old ticker and voice should be preserved and reused after inspection.

## New files (no shared file modifications)

- `bot/cloudflare/aqsa-live/index.html` — full-screen three-view Arabic RTL UI.
- `bot/cloudflare/aqsa-live/styles.css` — lightweight CSS, ticker, voice orb and responsive layout.
- `bot/cloudflare/aqsa-live/src/app.mjs` — UI orchestration, polling, DOM display, browser voice controls, auth-overlay.
- `bot/cloudflare/aqsa-live/src/api.mjs` — V1 real HTTP adapter with same-origin credentials, errors/auth checks.
- `bot/cloudflare/aqsa-live/src/mock.mjs` — labeled synthetic local scenarios.
- `bot/cloudflare/aqsa-live/src/model.mjs` — strict/bounded rendering and data normalization.
- `bot/cloudflare/aqsa-live/src/voice.mjs` — voice-capability/permission failure mapping.
- `bot/cloudflare/aqsa-live/scripts/dev-server.mjs` — localhost-only static server, zero dependencies.
- `bot/cloudflare/aqsa-live/test/*.test.mjs` — Node tests for UI data model, V1 API, job semantics and voice failures.
- `bot/cloudflare/aqsa-live/package.json` — **isolated package manifest**, no changes to root manifests.
- `bot/cloudflare/aqsa-live/README.md` — commands, contract, privacy, constraints.
- `docs/aqsa-parallel/ui/HANDOFF.md` — this handoff.
- Optional `aqsa-live-ui-additions.patch` — new-file patch generated from staging; apply against reviewed base only.

## Demo and verification

From repository root:
```bash
cd bot/cloudflare/aqsa-live
npm test
npm run check
npm run dev
```

Browse `http://127.0.0.1:4173/?mode=mock` to see **fully artificial** tender items and jobs. Development controls are shown only in localhost mock mode. For real API calls locally, use `http://127.0.0.1:4173/` (without `mode=mock`) **only after** arranging an authenticated backend/proxy under the same origin. The standalone static dev server is NOT a proxy and intentionally returns 404 for API requests. Remote sites cannot force mock via query string.

Verified:
- Node native `node:test`: **38 passed / 0 failed** after adding a Baghdad calendar boundary test.
- `npm run check` syntax checks for all JS modules and server.
- Dev server served HTML via localhost HTTP (Python urllib 200).
- Headless Chromium DOM-based smoke rendering (injected existing HTML/CSS and combined JS into an `about:blank` page because browser local navigation is policy-blocked) displayed six synthetic tenders, filtered Kirkuk to two, and showed `approval_required` without UI approval. No JS page errors in that restricted harness.

Not verified: original repository build/tests, real worker routes, real authentication/CSRF, actual microphone/audio, real provider rates, Cloudflare deploy, slow Windows laptop performance, visually comparing with existing screen. Browser local URL navigation was blocked by policy; native full-page browser local navigation cannot be claimed. The CSS/HTML DOM smoke was not an end-to-end HTTP browser test.

## Shared V1 contract adherence

- `POST /api/aqsa/v1/assistant/turn`: sends exactly `{request_id,conversation_id,text,client:"aqsa-live"}`.
- `GET /api/aqsa/v1/tenders`: accepts `{items:[...]}` and maps optional governorate, title, closing_date, sector, source metadata. Source is labeled verified **only** if server returns `source_verified: true`; missing fields remain explicit. No LLM calls for display refresh.
- `GET /api/aqsa/v1/jobs/{job_id}`: checks exact returned ID and displays one of the seven contract states. Progress only from backend; an ambiguous 100% while `running` is **not** displayed as completion.
- `status`: ok / clarification / approval_required / error; `screen`: tenders / assistant / work.
- `approval` is read-only. Voice yes/نعم never becomes authorization; no role or identity is sent from frontend.
- HTTP and mock modes share normalization. 401/403 lock/clear screen and **never** fall back to mocks.
- No LLM/fake business logic in real adapter.

**Explicit optional result extension** (for Codex review, not a silent route change): `result.kind` can be `document_preview` (only when `authorized:true`), `costing_table` or `supplier_comparison` with `columns`/`rows`; optional job `progress` 0–99 while running. Existing minimal V1 fields remain compatible. This allows rich work view without pretending the backend already provides it.

## Voice provider found and billable features

**Existing voice provider: UNKNOWN** (not present in uploaded archive and remote code not inspected).

Temporary standalone preview: browser `SpeechRecognition` / `webkitSpeechRecognition`, configured `ar-IQ`, with browser `speechSynthesis`. Actual STT service may be cloud-backed and unsupported for dialect; no claims of offline/private/on-prem speech. Click-to-talk only, no continuous stream and no wake word. Input voice duration estimate and session count are held in volatile browser memory; no confirmed per-minute provider pricing is available and no billing amount is invented. Never put API keys client-side.

## Required Cloudflare integration points

1. In authenticated checkout, record **actual shared baseline SHA** and repository guidance (e.g. `AGENTS.md`, project docs). Verify proper ownership; compare paths to avoid collision. Check existing tender ticker source and existing assistant pipeline/provider. Keep their behavior and visual semantics.
2. Cherry-pick only the **new-file additions** from this isolated package into a new branch forked from the real shared baseline (`feature/aqsa-live-ui`) — do not merge the staging history. Confirm no path conflicts.
3. Determine existing Cloudflare asset serving method and route: expose `bot/cloudflare/aqsa-live/index.html` + `styles.css` + `src/*.mjs` under a properly gated same-origin path (for example app-selected `/aqsa-live/`), adapting relative asset paths to that mounted route. **Do not edit `worker.js` in this Builder 1 deliverable**.
4. Using the verified backend session (Builder 2), bind same-origin `/api/aqsa/v1/assistant/turn`, `/api/aqsa/v1/tenders`, `/api/aqsa/v1/jobs/{job_id}`. API status 401/403 must be returned for unauthorized/expired session; enforce CSRF and origin checks for POST and per-user authorization on all three. If custom CSRF header needed, review and extend `src/api.mjs` before integrating; do not weaken protections.
5. Map actual tender fields via a **server-reviewed** adapter, not guessed data. Preserve live source/capture-time and source credibility rules. Ensure verified field comes only from backend. If actual tender backend fields differ, map there or modify mapper only with documented contract tests.
6. Review the existing voice implementation and integrate its authorized STT/TTS client transport as a replacement for optional browser bridge. Test microphone permission, interruption, Arabic dialect, streaming and costs. Prefer existing provider and no wake-word until verified on target laptop.
7. Have Builder 2 return authorized job/result/approval status; UI renders it read-only. No browser-created approvals, print, finalize, dispatch, Windows actions.
8. In a nonproduction environment run `npm test`, `npm run check`, root repository build/check tests and at least one real authenticated 401/403/200 cycle and a genuine backend job lifecycle. Verify CSP/asset paths, monitor memory (long open display), weak Windows laptop CPU, Arabic fonts, sound, kiosk auto return. Deploy only upon owner approval.

## Limitations and security notes

- UI cannot prove session authenticity: real backend alone must enforce login, expiry, CSRF, user/data access and authorized preview. `authorized:true` in a response is not a substitute for server-side permission.
- Offline: stale last-fetched data may remain visible **within an existing authenticated screen** until a 401/403 is received. For unattended public/kiosk screen, configure server-side device/session idle lock and a screen privacy timeout before production; verify this with owner. There is no fake offline approval.
- No audio recordings or transcripts written to persistent browser storage. Conversation ID stays in memory; no localStorage.
- Tender display capped at 80 items and duplicate ticker DOM reused only once, no new DOM on every frame. Transcripts limited to last user utterance and assistant response; no continuous recording.
- Dependency-free static frontend and no WebGL/video; 3-min tender refresh, bounded 6.5-sec job polling, stop/pause behavior for hidden tabs.
- Costs: there are no metered frontend services in this package; browser speech provider costs unknown until actual implementation inspected.
