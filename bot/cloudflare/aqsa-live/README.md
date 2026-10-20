# AQSA LIVE — Builder 1 UI (isolated preview)

Standalone, dependency-free, Arabic RTL frontend for tender display, text/voice interaction, and job results. It does **not** replace the existing production tender ticker, existing voice implementation, Worker or backend. No deploy, real print, approval, Windows command or LLM occurs here.

## Start

Prerequisites: Node.js 20+; no `npm install` needed.

```bash
cd bot/cloudflare/aqsa-live
npm test
npm run check
npm run dev
```

On the local laptop open `http://127.0.0.1:4173/?mode=mock`.

**The amber banner means all data, jobs, results and tenders are synthetic.** The bottom-left development panel demonstrates queued, running, completed, failed, offline, approval required, clarification, costing and supplier comparison. In a local preview, removing `?mode=mock` selects real HTTP mode. Any non-local host **always** uses real HTTP mode.

## What works independently

- Fullscreen scrolling tender ticker, manually selectable feature, governorate/sector/closing/source metadata and deadline highlight. Bounded at 80 items, no infinite DOM accumulation. Missing fields are shown as missing.
- Browser-controlled speech recognition (`ar-IQ`) and speech synthesis **where the browser provides it**, or typed input everywhere. Mic is off by default; there is no always-listening wake-word. Safe stop/cancel, text transcript, voice states, mute, idle return. No native/laptop models.
- Job view with server-reported state and progress (progress is never invented), preview of *explicitly authorized* documents, costing and comparison tables. No approval buttons, no direct business/OS actions.
- Real V1 API adapter with same-origin session cookies, no-cache, schema checks, abort and explicit auth gate on 401/403. No fake fallback on backend failure. 3-minute tender polling; 6.5-second job polling while relevant; hidden-tab refresh paused.
- Synthetic mock adapter for local developer testing only.

## Real API contract

`POST /api/aqsa/v1/assistant/turn`

```json
{"request_id":"uuid","conversation_id":"uuid","text":"شوفلي مناقصات كركوك","client":"aqsa-live"}
```

Return `request_id`, `conversation_id`, `status`, `screen`, `speech_text`, `data`, `job` and `approval` per shared V1 contract.

`GET /api/aqsa/v1/tenders`: `{ "items": [] }` (optionally `updated_at`). Each item:
```json
{
  "id":"tender-id","governorate":"كركوك","title":"عنوان",
  "closing_date":"2026-10-25","sector":"أعمال مدنية",
  "source_name":"المصدر","source_url":"https://example.org/",
  "source_verified":true
}
```

`GET /api/aqsa/v1/jobs/{job_id}`: `{"job_id":"job-123","state":"running","title":"مسودة","result":null,"error":null}`; optional numeric `progress` if actually measured. `result` optional extended V1 payload:
- `{ "kind":"document_preview", "authorized":true, "title":"...", "text":"..." }` — backend must authorize before returning.
- `{ "kind":"costing_table"|"supplier_comparison", "columns":["..."], "rows":[["..."]] }`
- `string` result (rendered only for `state:"completed"`).

Never inject browser-provided roles/identity; only backend session verifies user. Missing/invalid job states fail closed to non-completed display.

## Voice limitations and privacy

The package the owner supplied does not contain the actual old voice source or any deployment provider configuration, so **the original speech provider and metered cost are unknown**. This local preview uses browser Web Speech API as an **optional UX bridge**, not a claim of retaining the existing production provider. Availability of STT for Iraqi Arabic and where audio processing occurs depend on the user's browser; Web Speech can use third-party browser services. Run an informed owner/privacy review before production. `ar-IQ` is a preference, **not a guarantee**. TTS picks `ar-IQ`, another installed Arabic voice or browser default; if unavailable the text remains.

No wake-word is shipped: reliable private, inexpensive wake-word detection was not demonstrated. No continuous microphone, no API keys, no local models. Mic session count and approximate active seconds are shown in-memory, not billed usage; provider billing must be measured by the real speech backend.

## Security integration

- Host UI only behind your **existing** authenticated Cloudflare application, including session expiry, shared-screen lock, CSRF protection on POST, origin validation, short cache lifetime and authorized API responses. The UI cannot manufacture authentication.
- 401/403 clears tender/job/transcript and displays a blocking dialog. Do not cache tender responses publicly.
- Approval required is display-only. Do not add approve/print/send/OS dispatch handlers here. Voice cannot authenticate Hussein.
- Avoid placing privileged response data in a public browser session even with frontend checks. Authorize per user **on server**; do not return unauthorized document previews.
- Preview server binds only to localhost; do not deploy or expose it on the internet.
- Avoid merging over existing ticker/voice: inspect source and adapt integration, not replace.

More: `docs/aqsa-parallel/ui/HANDOFF.md`.
