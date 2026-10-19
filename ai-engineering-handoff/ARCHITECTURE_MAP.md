# ARCHITECTURE_MAP

Inspected: branch `claude/compassionate-keller-ezcep0` @ `da31cbe`. [V] = read in source, [I] = inferred, [U] = unknown.

## 1. Deployment topology
```mermaid
flowchart LR
  TG[Telegram users<br/>owner / manager / staff]
  subgraph CF[Cloudflare account]
    W[Worker aqsa-bot<br/>bot/single/worker.js]
    KV[(KV OFFICE_KV)]
    W <--> KV
  end
  subgraph G[Google account companyaqsaalfurat]
    GAS[Apps Script web app<br/>Code.gs]
    SH[(Sheets: queue + tenders)]
    DR[(Drive archive)]
    GAS <--> SH
    GAS <--> DR
  end
  subgraph PC[Office laptop Windows]
    AG[agent.ps1 + launcher.ps1<br/>poll every 5s]
    FAC[factory.py / office.py]
    PR[EPSON WF-5620]
    AG --> FAC
    AG --> PR
  end
  ITP[(itp.iq tenders API)]
  SES[Claude / Codex sessions<br/>bridge.py]
  WEB[Browser: /hq /office /nexus]
  MCPC[MCP client optional]
  TG -- webhook + secret --> W
  W -- "forward ?tg=SECRET (waitUntil)" --> GAS
  GAS -- X-Bot-Secret /office/push --> W
  GAS -- Bot API --> TG
  W -- Bot API --> TG
  AG -- X-Office-Pin poll/done/file --> W
  W -- cron */5 --> ITP
  WEB -- X-Office-Pin --> W
  SES -- api_key --> GAS
  SES -- X-PC-Key --> W
  MCPC -- Bearer --> W
  W -- api_key POST --> GAS
  DR -. Drive for Desktop G: .- AG
```
Hosting/CI facts: `wrangler.jsonc` (name `aqsa-bot`, main `bot/single/worker.js`, KV id committed, cron `*/5 * * * *`, `keep_vars`) [V]. CLAUDE.md says Cloudflare Workers Builds auto-deploys `main` [V as claim, U as live config]. README/DEPLOYMENT docs say the live worker may be named `aqsa-nexus` and warn auto-deploy is unverified [V as claim]. Apps Script deployment is manual copy-paste of `Code.gs` + "New version" [V: CLAUDE.md]. Laptop updates: HMAC-signed zip via `pc update` with owner approval [V].

## 2. Build pipeline
`bot/apps-script/{Config,Telegram,Storage,Bot,Search,Tenders,Admin,Office,Api,Setup,Poll,Worker}.gs` → `python3 bot/build.py` → `bot/single/Code.gs`. `bot/cloudflare/{worker.js + office/nexus/hq.html}` → `python3 bot/cloudflare/build.py` (HTML JSON-string-inlined at placeholders `'/*OFFICE_HTML*/'` etc.) → `bot/single/worker.js` (396 KB). Both outputs are committed; CI re-runs `npm run build` and fails on diff [V; I reproduced: clean]. No minification, no source maps, no TypeScript, zero runtime npm deps.

## 3. Worker internals (bot/cloudflare/worker.js, 984 lines)
- **Auth model:** `pinRole()` maps header `X-Office-Pin` to `owner` (OFFICE_PIN) / `manager` (MANAGER_PIN). `pinGate()` adds per-IP lockout (10 bad tries/15 min, counter in KV `bad:<ip>`) — used only by routes called from browsers. Laptop/other routes use bare `pinOk()` (string `===`, no lockout). Bot uses `botOk()` (X-Bot-Secret = TG_SECRET). Sessions use `pcWho()` (PC_KEY→"Claude", CODEX_KEY→"Codex").
- **Command queue:** KV `queue` = JSON array, cap 20 (`slice(-20)`), read-modify-write without CAS (`enqueue`, `officePoll`, `approvalButton`, `pcEnqueue`).
- **KV key map:** `queue`, `seen` (heartbeat ms), `offline`, `feed` (30), `itp`, `itp:at`, `itp:seen` (≤600 ids), `ai:jobs` (≤60), `f<id>` and `f<id>.<n>` + `m:f<id>` (uploaded files / 20 MB parts, TTL 3 d), `pp:<tk>` (print buttons, 14 d), `ap:<id>` (approvals, 1 h), `pr:<id>` (op results, 24 h), `pa:<id>` (big args), `bad:<ip>` (900 s).
- **Data endpoints:** `/office/data?what=tenders|requests` proxies Apps Script (`api_key` in POST body) with Cache API 120 s; `what=itp` serves KV `itp`.
- **Limits baked in:** upload single request 15 MB; chunked 150 MB (20 MB parts, KV 25 MB value cap); MCP body 16 KB; feed 30; AI body 6000 chars / result 20000.

## 4. Apps Script internals
- Entry `doPost`: if body has `api_key` → `handleApi_` (list, files, update, upload, deliver, notify, tenders_sync, tenders_list); else requires `?tg=` secret then `handleUpdate_` (state machine in Script cache/props via `Storage.gs getState_/setState_`).
- Roles: `ALLOWED_IDS` (staff), `OWNER_ID`, `MANAGER_ID`, `WATCH_IDS` (see everything). `isPlainManager_` yields a trimmed menu for the director.
- Data: Google Sheet "طابور بوت أقصى الفرات" (tabs الطلبات, الوصولات, مؤقت; `REQUEST_HEADERS` 17 columns) via `getDataRange().getValues()` on every read (O(n) per call); `LockService.getScriptLock` used in only 2 places (`nextRequestId_`, `pollUpdates`).
- Search: Drive archive folder `ARCHIVE_FOLDER_ID`; `tenderQuery_` answers manager questions from worker's itp data; daily brief trigger `dailyTenderBrief` 07:50.
- Two ingestion modes: webhook via Worker (`useWorker`) or 1-minute polling (`pollUpdates`).

## 5. Laptop agent
Single `while` loop, one command at a time. Config-driven allow-list (`$allow`, plus Google Drive root auto-added). `Pc-Op` switch implements fixed ops; `Run-Factory` allows only `build|check|docs`; `install` maps names → winget IDs (15 apps incl. AnyDesk, Zoom); updates verified by SHA-256 + HMAC(`aqsa-office|ver|sha`) with `cfg.updateKey`, staged, version-pinned, `launcher.ps1` rolls back after 3 failed starts. Backups before overwrite (`_نسخ_قبل_التعديل`). Files are never deleted (printed → «انطبع»/«ما انطبع»).

## 6. Data model (implicit — no schema/migrations anywhere)
- **Request row** (Sheets): id `R<yymmdd>-<nnn>`, date, type, chat_id, requester, company, number, entity, closing, price, reason, notes, folder ids, status, status note, updated.
- **Tender (itp, KV):** `{id,title,type,subject,number,entity,ministry,place,cost,cur,doc,publish,close,gov,sub,tags,pdf,ext,rep}`.
- **Tender (curated, Sheets):** `{key,title,entity,number,gov,category,cost,closing,link,fit,notes,status,added}`.
- **Command:** `{id, cmd|op, args|argsRef, text, chat, name, file}`.
- **AI job:** `{id,to,title,body,ref,status,result,by,at,upd,taker,from}`.
- **Company master (laptop, JSON):** `الشركات.json` (letter template, next outgoing number, skipped numbers, docs expiry), `الجهات/*.json` per-entity recipes, `حالة.json`; logs `سجل الصادر.xlsx`, `سجل المناقصات.xlsx` — files on the laptop, not in repo [U: contents].

## 7. Frontends
- `/hq` (`hq.html`, 249 lines, vanilla JS, no framework) — V2 command center; PIN kept in `sessionStorage`; strict-ish CSP (`script-src 'unsafe-inline'`, `connect-src 'self'`); `esc()` used for interpolation.
- `/office` (2123 lines) — virtual 3D office (WebGL, custom code) + panels; PIN in `localStorage`; no CSP.
- `/nexus` (789 lines) — command center + AI bridge + laptop browser; PIN in `localStorage`; `X-Frame-Options: SAMEORIGIN` only.
- ~62 `innerHTML` assignments across the three pages (hq 14, office 16, nexus 32) — XSS depends on consistent escaping of itp.iq / Sheet content [V: counts; escaping completeness for office/nexus NOT audited].

## 8. External dependencies / integrations
Telegram Bot API; Google (Apps Script, Sheets, Drive, optional Drive for Desktop on laptop); itp.iq public API (undocumented, UA-gated); Cloudflare Workers/KV/Cache API; winget packages on laptop; Google Fonts (HQ). No payment, email, or paid-AI API integration (by design; AI work is done by human-triggered Claude/Codex sessions).
