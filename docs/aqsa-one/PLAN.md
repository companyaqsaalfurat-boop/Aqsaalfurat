# AQSA ONE — Suhail-first development increment

Approved source: owner mission and proposed plan accepted 2026-10-20. Baseline 88c31e1. Worktree /workspace/aqsa-one; branch feature/aqsa-one-suhail-first.

Goal: make existing Suhail the authenticated default homepage and prove Iraqi text/voice -> filtered results -> open second -> preliminary analysis -> idle. Reuse actual cached tender ports, CORE decimal costing and secure sessions. No deploy, push, DNS, paid activation, real laptop actions, printing or communications.

## Shared contracts (freeze before parallel implementation)

- Retain existing POST /api/aqsa/v1/assistant/turn and response fields. Add optional request `action: {type:'open_tender', tender_id:string}` for clicks; retain text (UI supplies 'افتح المناقصة المحددة'). Validate at server; ID must belong to that conversation's displayed result IDs. Never accept arbitrary business-tool names.
- Responses add `actions: Array<{type: 'show_tenders'|'open_tender'|'show_tender_analysis'|'show_cost_breakdown'|'return_to_idle', tender_id?:string}>`. Existing response.data carries payload; actions only choose allowlisted renderers. Backend derives instructions from verified result kind, never raw LLM output. Frontend validates type, ID and matching data.kind; rejects unknown/mismatched instructions.
- show_tenders pairs tender_list; open_tender pairs get_tender_details; show_tender_analysis pairs analyze_tender; show_cost_breakdown pairs estimate_cost; return_to_idle pairs idle. Other existing data kinds continue bounded legacy renderers.
- open/select always returns real details and selected tender ID. Both spoken ordinals and button actions synchronize server context. Selection outside current result IDs fails safely. Search resets selection/analysis. Max active result list remains 20 in this increment, visibly labelled; no unimplemented pagination promise.
- Shared filters: args governorate, sector and query, validated strings. Electricity maps reviewed Arabic كهرباء/كهربائية and English electricity/electrical/power from actual available title/sector/issuer fields. Preserve source limitations; never infer nonexistent qualifications.
- UI keeps separate idleTenders and ordered active results. Refresh touches idle feed only; return_to_idle keeps conversation IDs until next search/session expiration. 80-second default idle timeout configurable via validated local preference, never aborts backend jobs.
- Voice module exported createSpeechController({synthesis,Utterance,onState,onError, timers?}) -> {speak(text),stop(),setMuted(bool),setVolume(number),destroy()}; state callback idle/speaking, error callback Iraqi-readable message. Controller owns Arabic voice choice, voiceschanged, start/end/error watchdog and cancellation. UI owner wires module, mute and volume. Recognition stays push-to-talk in app, same sendText path; no wake word.

## Ownership / acceptance / progress

| Task | Owner | Priority | Dependencies | Acceptance | State |
|---|---|---|---|---|---|
| Contracts, routing, admin gate, build, docs | root | P0 | baseline | / is Suhail, /admin owner-only, generated output rebuilt | complete: routing3/3; final suite212 JS +3 Python pass |
| Parser, executor, filters, cache metadata | backend implementer | P0 | contracts | exact commands + typed ID selection + safe display actions | complete: integrated and independently reviewed |
| UI rendering, results stability, navigation, mic wiring | UI implementer | P0 | contracts | visible second ID/details/analysis; no launchers; refresh stable | complete: integrated and independently reviewed |
| Speech synthesis controller | voice implementer | P1 | contract | mute/volume/Arabic selection/error/watchdog tested | complete: integrated and independently reviewed |
| Browser/integration acceptance tests | test implementer | P0 | contracts then integrated app | typed + simulated mic full sequence, permissions/failures | complete: integrated and independently reviewed |
| Independent review | reviewer | P0 | implementation/tests | security/spec findings resolved | complete: integrated and independently reviewed |

## Review focus

Stale result ordering; clicked and spoken selection divergence; delayed replies during new recognition; unknown display instructions; session expiry while offline. Tests must exercise these. No raw PIN storage or reuse to bridge old office APIs.

Ruling: external worktree used rather than altering checkout or adding ignore rules. No dependencies installed: existing tests use built-ins and preinstalled Chromium/Playwright. Preserve old source/routes; admin initially gates existing owner services rather than redesigning them. No real OpenAI calls or credential changes; owner explicitly chose mocks when not configured.

## Deferred, explicit limits

Full package generation, live Windows verification, atomic official numbering/printing, durable analysis-to-decision migration, production knowledge curation, general-chat/OpenAI adapter and measured provider budgets are later increments. Current draft request is not a tender package. Existing KV queue has verified RMW/read-clear risks; never enable new sensitive automation through it. No custom domain proven; keep DNS unchanged.

## Execution ledger

- Parallel coding agents actually launched: backend_impl, ui_impl, voice_impl, browser_impl. Read-only audit agents preceded implementation.
- Baseline npm test:55 total,47 pass,8 optional skipped. No pre-existing failures.
- Voice/routes independent review: approved; voice13/13, root/admin3/3 after generated rebuild.
- Backend/UI independent review found two P1 stale-context variants: interrupted and failed responses could commit unseen server result ordering. Fixed by conversation rotation and result invalidation while preserving background job state; browser regressions test real server commit before withholding/aborting response. Scoped re-review approved.
- Ruling: source-preserving legacy paths stay reachable deliberately; only normal homepage changes. No raw PIN bridge was added.
- Ruling: unknown or failed response invalidates conversational references rather than retaining misleading ordinal selection; user can repeat search. Existing jobs are unaffected.
- Ruling: optional wake word, general-chat/AI activation and production jobs remain explicitly unsupported in this increment.

- Final verification: npm run build + npm run check with Chromium:216 JS,212 passed,4 PowerShell skipped,0 failed; Python3/3. Generated frontend10/10 exact. Independent final review approved, including final RTL clip fix.
- Final browser regression confirms24 forced RTL scroll/focus attempts remain in bounds. Legacy browsers lacking overflow:clip retain documented fallback limitation.
- Current deliverable complete for approved first increment; later work and production blockers are explicit in README_AR.md. No tasks continue after the session ends.

- Verified implementation commit: 0188865; documentation/evidence committed separately immediately after. Branch retained locally, no push/merge/deployment.

## توافق PR #6 ويا main بعد PR #5

- سبب التعارض: `main` تقدّم إلى `dd01b83` (PR #5) وعدّل نفس مصادر الواجهة والموارد المولّدة، واختباران استعملا نفس اسم الملف.
- دمج main إلى فرع العمل فقط؛ الدمج النهائي إلى main يبقى لحارث.
- ملكية الحل بالتوازي: merge_ui لمصادر واجهة سهيل؛ merge_tests للاختبارات؛ root للتوجيه وسياسات الأصل والموارد المولّدة والتوثيق؛ merge_review مراجعة قرائية مستقلة.
- الحفاظ على أصول API المسموحة المتعددة، والتحويل الاختياري للصفحات فقط، وHQ القديم ودخوله وخروجه وإطاره من نفس الأصل. لا DNS أو إعداد مدفوع أو تنفيذ لابتوب حقيقي.
- الواجهة الافتراضية تبقى سهيل مباشرة بقرار حارث الأحدث؛ /admin للمالك، و/hq محفوظ للتوافق. إزالة زر سهيل العائم المكرر مع بقاء المايك الأصلي. مدير العرض يستمد دوره من الجلسة الموثّقة، مو query parameter.
- إبقاء اختبارات سهيل9، ونقل اختبارات HQ الواردة4 إلى `tests/aqsa-hq-browser.test.mjs` حتى ما يضيع أي ملف بسبب add/add. توسيع test:one:browser لتشغيل المجموعتين.
- موارد dev-assets وbot/single/worker.js أعيد توليدها من المصدر؛ لا حل يدوي للحزمة المولّدة. تحديث CLAUDE والوثيقة التاريخية حتى ما ترجع جلسة لاحقة تجربة HQ للواجهة الافتراضية.
