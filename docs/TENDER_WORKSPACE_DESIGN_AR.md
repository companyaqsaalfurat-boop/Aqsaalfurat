# «مشروع مناقصة» — وثيقة تصميم (TENDER-WORKSPACE)

> الحالة: **تصميم راجعه المشرف (Opus) 2026-11-12** ويه تصحيحات: هجرة الروابط صارت **015** (014 لدراسة الليل)، وصفّا الطباعة ودراسة الليل محدّثين بعد #77 و#78. ماكو كود. المرجع: `docs/SUHAIL_WORLD_CLASS_PLAN_2026-11-11_AR.md` §7.
> القاعدة من الخطة: **سجل المناقصات هو المرساة؛ لا جدول مكرر.** كل الأسطر تحت مأخوذة من الكود على `main` (f8385aa).

## 1) جرد الواقع (اللي بالكود فعلاً)

| المصدر | الملف:السطر | مفتاح الربط بالمناقصة | العلم | شنو يرجع |
|---|---|---|---|---|
| **السجل (المرساة)** | `aqsa-executor/tender-register.mjs:24-162`، جدول `aqsa_tender_register` بهجرة 006 | `(company_id, tender_id)`؛ و`tender_id` = **رقم itp** (`worker.js:1084` `id: x.tenderId` ثم `seen()` بـ `worker.js:1126`) | `TENDER_REGISTER_ENABLED` (+ `TENDER_REGISTER_REMINDERS` للتذكير، `worker.js:315`) | `summary()` (آخر 250 مناقصة + الكفالات + عدادات + اقتراحات)، `outcome()`، `due()`. المسار: `/api/aqsa/v1/owner/tender-register` بـ `op.register` (`suhail-v2.mjs:52-58`) |
| أحداث السجل | `aqsa_tender_events` (هجرة 006) | `(company_id, tender_id)` | نفس العلم | سطر لكل `outcome()` (`tender-register.mjs:70`) |
| **المواعيد والكفالات** | `aqsa_expiries`، `tender-register.mjs:75-114` | **ماكو ربط**: المفتاح `(company_id, ref)` (رقم الكفالة) بدون `tender_id` | `TENDER_REGISTER_ENABLED` | `ref, kind, amount_iqd, expiry_date`؛ موعد الغلق بس من `closing_date` بالسجل |
| **الأصول (الملفات)** | `aqsa-integration/files-store.mjs:131-284`، جدول `suhail_files` (هجرة 012) | `tender_id` اختياري **نص حر** من المتصفح (`worker.js:994`، يتقص 80 حرف، ما ينفحص ضد السجل) + `sha256` | `SUHAIL_FILES_R2_ENABLED` + ربط `SUHAIL_FILES_BUCKET` (`files-store.mjs:22`) — مطفي | `{id, sha256, size, name, mime, tender_id}`؛ ماكو دالة «ملفات مناقصة» (القراءة بالـ id بس) |
| **الحقائق والمراجع** | `aqsa-integration/evidence-api.mjs`؛ `suhail_doc_sources/pages/facts` (هجرة 011) | `source_sha256` أساسي؛ `tender_id` اختياري يجي ويه `ingest` (`evidence-api.mjs:58`، regex بالسطر 20، ما ينفحص ضد السجل) | `SUHAIL_EVIDENCE_ENABLED` (`worker.mjs:423`) | `GET /evidence/sources?tender_id=` و`/evidence/ask` (قواعد بس، بدون ذكاء) بـ `op.tenders.read` |
| **الدراسة (مسار الوثائق)** | `suhail-brain/document-lane.mjs:249-367`، المسار `suhail-v2.mjs:138-172` | `tenderId` إجباري (regex `:252`) لكن **ما ينحفظ ويه النتيجة**؛ ينحفظ بس بسجل الكلفة | `SUHAIL_DOCUMENT_LANE_ENABLED` + المفتاح | نتيجة `study` للمتصل بس (ماكو قراءة لاحقة) |
| ذاكرة النتائج | `suhail-brain/result-cache.mjs:47-74`، هجرة 007 | **ماكو `tender_id`**؛ `company_id` + `source_sha256` (فهرس `suhail_ai_result_cache_source`) + `task` | `SUHAIL_AI_RESULT_CACHE` | النتيجة المخزونة بمفتاح الكاش |
| الدراسة القديمة (اللي يعتمدها القرار) | `aqsa-integration/decisions.mjs:21-30` `latestAnalysis` من KV `ai:jobs` | `ref.tender` = رقم itp، `purpose='tender_analysis'` | ماكو علم | `{ref, hash}` لأحدث دراسة منجزة |
| **قرار «ندخل»** | `decisions.mjs:63-95` (`recordBoundDecision`)، `:102-135` (`verifyPackageAuthorization`، `decisionStatus`)، جدول `aqsa_decisions` (هجرة 002) + `decision-gate.mjs` (Durable Object باسم `[company_id, tender_id]`، `:13`) | `(tender_id, company_id)`؛ القرار مربوط بنسخة المناقصة وبصمة الدراسة (`binding_hash`) | `AQSA_LIVE_ENABLED` + ربط `AQSA_DECISION_GATE` | `decisionStatus()` يرجع `{package_authorized, reason, decision_id, expires_at}` — **موجودة بس محد يستدعيها** خارج الاختبارات |
| **كلفة الذكاء لكل مناقصة** | `aqsa-executor/tender-costs.mjs` + `aqsa_tender_costs` (هجرة 003)، الكتابة `d1-store.mjs:315` | `tender_id` (نص)؛ **ماكو `company_id`** بالجدول | ماكو علم خاص (يكتب لما المسار يشتغل) | تكلفة micro-USD بالشهر. **هذي كلفة الذكاء، مو كلفة العطاء** |
| **نسخة التسعير (Plan P)** | `suhail-pricing/store.mjs:7`، `suhail_pricing_versions` | `(company_id, tender_id)`؛ `tender_id` يكتبه المستخدم (`api.mjs:16,84`) بدون فحص ضد السجل | `SUHAIL_PRICE_ENGINE_ENABLED` | أحدث نسخة (`revision`، `estimate_iqd`، المجموع) بـ `op.pricing` |
| **الحزمة + المدقق** | المصنع: `factory_agent.py:158-164,255-257` ← `engine/checker.py` (حد الـ20%: `:96-100`) | **ماكو ربط**: أوامر `tender_check`/`tender_official` تحمل `path` بس (`validation.mjs:69,71`). الاستثناء: مهمة `draft_tender_request` تحمل `tender_id` و`decision_id` (`worker.mjs` `draftRequestParams`) | `target='factory'` + موافقة تلغرام للحساس | نتيجة المهمة بـ `aqex_jobs.result`: `check_summary`, `send_blocked` |
| **الموافقات** | `aqex_approvals` (هجرة 001) | `job_id` بس؛ الربط بالمناقصة غير مباشر عبر `aqex_jobs.params_json.tender_id` (موجود لـ `draft_tender_request` بس) | — | `state: pending/approved/rejected` |
| **مهام الطباعة** | `archive.mjs:108-114` (`printpath` ← `queueLaptopCommand`، `worker.mjs:419`)؛ بوت: `pp:<tk>` بـ KV (`worker.js:760-764`) | **ماكو ربط** (`path` بس). **تحديث المشرف (#78):** `print_state` صار موجود (`validation.mjs` `PRINT_STATES`، و`archive.mjs` `print-status` يرجّع `print_state`/`print_detail`) | `SUHAIL_ARCHIVE_ENABLED` | حالة مهمة `laptop_command` |
| **مسار الأرشيف** | `aqsa-integration/archive.mjs:6,15-20` | **ماكو ربط**: مجلدات الدرايف بالاسم (`ARCHIVE_ROOT` + أسماء المجلدات) | `SUHAIL_ARCHIVE_ENABLED` | مسار ويندوز + قائمة ملفات، بـ `op.archive` |
| **دراسة الليل** | `suhail-brain/batch-lane.mjs` + **تحديث المشرف (#77):** `suhail-brain/batch-queue.mjs` صار موجود ومربوط بـ cron وزر «ادرسها الليلة» (`/api/aqsa/v1/suhail/batch/queue`، جدول `suhail_batch_queue` بهجرة 014، المفتاح `tender_key` = رقم itp، والنتيجة تنحفظ `verdict_json`) | `key` المناقصة ← `custom_id` (`:25`)؛ بـ `batch-lane.mjs` وحده النتيجة ما تنحفظ؛ `batch-queue.mjs` (#77) يحفظها بـ `suhail_batch_queue.verdict_json` | `SUHAIL_BATCH_ENABLED` + `SUHAIL_BATCH_CONFIG`؛ مربوط بالـ cron الموجود من #77 (مطفي) | — |

## 2) مشكلة الهوية

**الواقع:** الجداول اللي بيها `tender_id` (السجل، القرارات، الملفات، المراجع، التسعير، كلفة الذكاء) كلها تستعمل **نص حر** وما وحدة منها تتأكد إنه موجود بالسجل. الأرشيف والمصنع والطباعة والكفالات ما بيهم `tender_id` أصلاً. والسجل ما يعرف إلا مناقصات itp (`seen()` من المزامنة بس)؛ الدعوات المباشرة (LMD، الإيميل) ماكو طريق تدخل بيه.

**الحل المقترح (واحد):** `aqsa_tender_register.tender_id` هو **المفتاح الوحيد**، ويه **جدول روابط صغير** للأشياء اللي ما تكدر تحمل المفتاح:

```sql
-- هجرة 015 (REVIEW_ONLY، مرحلة 2 بس)
CREATE TABLE aqsa_tender_links(
 company_id TEXT NOT NULL, tender_id TEXT NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN ('source_sha256','file_id','archive_folder','factory_path','expiry_ref','job_id','pricing_tender')),
 ref TEXT NOT NULL CHECK(length(ref)<=500), added_by TEXT NOT NULL, added_at INTEGER NOT NULL,
 PRIMARY KEY(company_id,kind,ref),               -- كل مرجع يتبع مناقصة وحدة بس
 FOREIGN KEY(company_id,tender_id) REFERENCES aqsa_tender_register(company_id,tender_id));
```
- مناقصة itp: `tender_id` = رقم itp (مثل اليوم). دعوة مو من المنصة: `m-<YYYYMMDD>-<6 حروف عشوائية>` ينخلق بفعل «سجّل دعوة» (مرحلة 2) ويدخل السجل بـ `stage='seen'`.
- هذا **مو سجل مكرر**: ماكو بيه عنوان ولا جهة ولا مرحلة؛ بس «هذا المرجع يخص هذي المناقصة»، والربط يسويه إنسان (أو الخادم وقت فعل معروف المناقصة).
- الجداول اللي بيها `tender_id` من قبل تبقى؛ المرحلة 2 تضيف فحص «موجود بالسجل» وقت الكتابة (`files commit`، `evidence ingest`، `pricing drafts`).

**البدائل المرفوضة:**
1. *أعمدة جديدة بالسجل (`archive_path`، `source_sha`...)*: مرفوض؛ المناقصة بيها أكثر من ملف ومصدر ومهمة، وكل ميزة جديدة تحتاج هجرة على المرساة.
2. *مطابقة تلقائية بالعنوان/رقم المناقصة/اسم المجلد*: مرفوض؛ أرقام الجهات تتكرر وأسماء المجلدات حرة، والغلط هنا يعرض دراسة أو سعر مناقصة على ثانية.
3. *`source_sha256` كمفتاح*: مرفوض؛ يتغير ويه كل نسخة وثيقة (ملحق، توضيح)، والمناقصة الوحدة إلها أكثر من مصدر.
4. *جدول «مشاريع» جديد فوق السجل*: مرفوض صراحة بالخطة (لا جدول مكرر).

## 3) عقد API (المرحلة 1: قراءة بس)

`GET /api/aqsa/v1/tenders/<tender_id>/workspace`
- `tender_id` يطابق `^[A-Za-z0-9][A-Za-z0-9_.:-]{0,119}$` (نفس `evidence-api.mjs:20`). ماكو query params (أي param = 400 `INVALID_QUERY`).
- الهوية: `verifySession` من الخادم؛ البوابة `can(identity,'op.tenders.read')` من `policy.mjs`. وكل قسم يفحص صلاحيته بنفسه؛ إذا ماكو صلاحية القسم يرجع `{"state":"disabled","reason":"not_authorized"}` بدل ما يخفيه (بالسياسة القديمة المدير ما عنده `op.register` ولا `op.archive` ولا `op.pricing`، `policy.mjs:51`).
- العلم `SUHAIL_TENDER_WORKSPACE!=='1'` ← 404 `NOT_FOUND` (مو 503، حتى ما يبين المسار).
- مناقصة مو بالسجل ← 404 `TENDER_NOT_FOUND`. السجل مطفي ← 503 `TENDER_REGISTER_DISABLED`.
- `company_id` من الجلسة دائماً، مو من الطلب.
- الحجم: كل قائمة ≤ 20 عنصر (`truncated:true` إذا أكثر)، النصوص ≤ 300 حرف، الرد كله ≤ 64 KiB (أكثر = نقص القوائم مو خطأ). `cache-control: no-store`.
- **ممنوع بالرد:** أسرار، مفاتيح أجهزة، `lease_token`، `binding_hash`، نص الدراسة الكامل، روابط تنزيل R2، `params_json` الخام، **أرقام حسابات مصرفية** (قوالب LMD بيها حساب؛ ماكو قسم يقرا محتوى الكتب)، وأي تفاصيل أجور (قرار التسعير 2026-11-05).
- كل قسم يُحسب بـ `Promise.allSettled`؛ فشل قسم = `state:"error"` بكود عام (`SECTION_UNAVAILABLE`) وباقي الأقسام تطلع. ماكو `e.message` بالرد.

```jsonc
{
 "schema": 1, "tender_id": "12345", "generated_at": "2026-11-11T09:00:00Z",
 "header": {"state":"ok","title":"…","entity":"…","number":"…","governorate":"كركوك",
   "estimated_cost_iqd":830000000,"closing_date":"2026-11-30","stage":"studied",
   "itp_url":"https://itp.iq/BUSINESS/tenders/12345"},        // itp_url بس إذا الرقم رقمي
 "next_step": {"code":"await_manager_decision","text_ar":"الدراسة جاهزة، تنتظر قرار المدير","blocked_by":[]},
 "sections": {
  "files":    {"state":"disabled","reason":"flag_off"},                 // SUHAIL_FILES_R2_ENABLED
  "evidence": {"state":"ok","items":[{"source_sha256":"…","name":"…","pages":40,"complete":true,"created_at":0}],"truncated":false},
  "study":    {"state":"ok","origin":"ai_jobs|result_cache","task":"study","at":0,"summary_ar":"…≤300…",
               "verdict":"enter|skip|unknown","reviewed":false},
  "decision": {"state":"ok","package_authorized":false,"decision":"pending|enter|skip","decision_id":null,"expires_at":null,
               "reason":"NO_DECISION"},                                  // من decisionStatus() + /state بالبوابة
  "pricing":  {"state":"empty","reason":"no_version"},                  // أو {revision, total_iqd, estimate_iqd, deviation_pct, band:"ok|warn|excluded"}
  "package":  {"state":"empty","reason":"not_linked"},                   // أو {job_id, at, check_ok, send_blocked, check_summary≤300}
  "approvals":{"state":"empty","items":[]},                              // {job_id, op, state, at}
  "print":    {"state":"empty","reason":"not_linked"},                   // {job_id, state, at}
  "archive":  {"state":"empty","reason":"not_linked"},                   // {path} بعد الربط
  "deadlines":{"state":"ok","closing_date":"2026-11-30","days_left":19,"guarantees":[]},
  "ai_cost":  {"state":"ok","month":"2026-11","cost_micros":42000,"runs":2},  // admin.ai.budget بس
  "night":    {"state":"disabled","reason":"flag_off"}            // SUHAIL_BATCH_ENABLED؛ إذا شغال: {status, fit, reason} من suhail_batch_queue
 },
 "events": [{"stage":"rated","actor":"system","at":0,"notes":"…"}]      // آخر 20 من aqsa_tender_events
}
```
- `state`: `ok` (بيانات)، `empty` (الميزة شغالة بس ماكو بيانات؛ `reason`: `no_data|not_linked|no_version`)، `disabled` (`reason`: `flag_off|missing_binding|missing_table|not_authorized|not_wired`)، `error`.
- **«ماكو جدول» = `disabled/missing_table`** مو `error` (القاعدة 4 بالخطة: الكود يتحمل غياب الهجرة).
- `deviation_pct` = (المجموع − التخميني)/التخميني؛ `band`: `<15%` ok، `15–<20%` warn، `≥20%` excluded (نفس `checker.py:18-19,96`). **عرض بس؛ ماكو أي تصحيح** (القاعدة 10).
- المرحلة 1 ما تقرا `aqsa_tender_links` (ما موجود)، فالأقسام `package/print/archive` ترجع `empty/not_linked` بصراحة، و`files/evidence/pricing` تستعمل `tender_id` المكتوب بجداولها (مطابقة حرفية بس).

## 4) الحالات

المراحل الموجودة بالسجل (`tender-register.mjs:6`):
```
seen ─► rated ─► studied ─► decided ─┬─► built ─► submitted ─► opened ─┬─► won
  │       │         │                │(enter)                            └─► lost
  └───────┴─────────┴────────────────┴─(skip / تجاوز الغلق)────────────────► cancelled
```
| انتقال | المصدر الحقيقي اليوم | المقترح (مرحلة 2) |
|---|---|---|
| → seen | مزامنة itp تلقائي (`worker.js:1126`) | + «سجّل دعوة» يدوي لـ `m-…` |
| → rated | **ماكو كاتب** (التقييم يروح لـ KV `itp` بس، `worker.js:1120`) | الخادم يرفعها بعد التقييم |
| → studied | **ماكو كاتب** | الخادم بعد دراسة ناجحة مربوطة بالمناقصة |
| → decided | **ماكو كاتب**؛ القرار الحقيقي بـ `aqsa_decisions` | يُشتق من `aqsa_decisions`، مو يدوي |
| → built | يدوي بـ `outcome()` | الخادم بعد مهمة مصنع مربوطة **ونتيجة مدقق ناجحة** |
| → submitted/opened/won/lost/cancelled | يدوي حارث (`outcome()`، قرار 2026-10-31) | يبقى يدوي حارث |

**الممنوع (يتفرض بالخادم، مو بالواجهة):**
1. ماكو `built`/بناء حزمة رسمية إلا ويه `verifyPackageAuthorization().authorized===true` (CLAUDE.md: «ما تبني الحزمة إلا إذا قالوا ندخل»). اليوم `outcome()` يقبل أي انتقال (`:56-73`) بدون فحص الترتيب ولا القرار — **ثغرة**.
2. ماكو `submitted` إذا آخر نتيجة مدقق `send_blocked=true`، أو الانحراف عن التخميني **≥20% زيادة أو نقص** (م13/ثالثاً/أ). ماكو «تصحيح» بتحجيم البنود.
3. `won/lost` من حارث بس، و`lost` يحتاج الفايز وسعره (موجود `:61-62`).
4. ماكو رجوع لورا بعد `submitted` إلا `cancelled`.
5. القرار ينتهي (`expires_at`) أو يتغير نسخة المناقصة ← الواجهة تعرض «القرار انتهى/تغيرت المناقصة» وتمنع البناء.

## 5) الواجهة (`/suhail-app/tender.html?id=…`، 360px، RTL)

ترتيب من فوك لجوه (كل قسم بطاقة قابلة للطي؛ المفتوحة افتراضياً: 1–3):
1. **الرأس**: العنوان، الجهة، التخميني (بفواصل)، **الغلق + باقي كم يوم** (أحمر ≤3)، شارة المرحلة.
2. **الخطوة التالية** (زر/نص واحد واضح من `next_step`): مثل «انتظار قرار المدير»، «القرار انتهى»، «الحزمة واكفة: المدقق لكى غلط»، «سجّل النتيجة». بالمرحلة 1 نص بس، بدون زر.
3. **تنبيهات حمراء**: انحراف ≥20%، `send_blocked`، القرار منتهي، كفالة تنتهي ≤7 أيام.
4. الدراسة (ملخص + «مراجعة؟») ← 5. القرار ← 6. التسعير (المجموع، الانحراف، الشريط) ← 7. الحزمة والمدقق ← 8. الموافقات والطباعة ← 9. الملفات والمراجع ← 10. الأرشيف ← 11. المواعيد والكفالات ← 12. السجل الزمني (`events`).
- كل قسم `disabled` يطلع بسطر رمادي صريح («مطفي»، «مو مربوط بعد»، «ما عندك صلاحية») — ماكو قسم يختفي بصمت.
- **`textContent` بس** لكل نص من الخادم؛ القوالب ثابتة بـ `createElement`. ماكو `innerHTML` لبيانات.
- الأرقام: `Intl.NumberFormat('ar-IQ')`؛ التواريخ ISO ← عرض محلي. ماكو مكتبات خارجية (CSP `script-src 'self'`، `worker.mjs:292`).
- الدخول للصفحة: من شاشة المناقصات/السجل بسُهيل (رابط بكل صف)، ومن زر الصوت «افتح مناقصة …» لاحقاً.

## 6) مراحل التنفيذ

### المرحلة 1 🟢 — قراءة بس، ورا `SUHAIL_TENDER_WORKSPACE` (مطفي)
- **الملفات:** جديد `aqsa-integration/tender-workspace.mjs` (`createTenderWorkspaceApi({verifySession, db, kv, gate, policyEnv, flags})`)، ربط بـ `aqsa-integration/worker.mjs` (factory مثل `evidenceFactory`)، صفحة `suhail-app/tender.html` + `src/tender.mjs`، رابط من صفحة السجل، `python bot/cloudflare/build.py`. **ماكو هجرة.**
- **إعادة استعمال لا نسخ:** `decisionStatus()` و`readGateState()`، `latestAnalysis` (منطق القراءة)، `summarizeCosts`، `store.latest()` بالتسعير، `can()`.
- **اختبارات القبول** (`tests/aqsa-tender-workspace.test.mjs`):
  1. العلم مطفي ← 404، وماكو استعلام D1 ينضرب.
  2. بدون جلسة ← 401؛ دور مجهول ← 403؛ مدير بالسياسة القديمة ← `pricing/archive/register-sections = disabled/not_authorized` والرأس يطلع.
  3. شركة ثانية بنفس `tender_id` ← 404 (عزل `company_id`).
  4. كل جدول ناقص (006/007/011/012/pricing) ← قسمه `disabled/missing_table` والرد 200.
  5. فشل قسم ← `error` والباقي `ok`.
  6. انحراف 19.9% ← `warn`، 20.0% و−20.0% ← `excluded` (نفس حدود `checker.py`).
  7. الرد ما بيه `binding_hash` ولا `lease_token` ولا `params_json` ولا أي نص بشكل IBAN/رقم حساب (فحص regex بالاختبار)، وحجمه ≤64 KiB ويه 1000 حدث.
  8. `tender_id` بيه `/` أو `..` أو 121 حرف ← 400.
  9. الصفحة: فحص ثابت إن `tender.mjs` ما بيه `innerHTML`.
  10. `npm run check` EXIT 0 (خط الأساس بالخطة §1/5).
- **المخاطر:** (أ) مطابقة `tender_id` الحرفية تخلي ملف أو تسعير بـ id مكتوب غلط يختفي ← نعرض «مو مربوط» بصراحة، مو نخمّن. (ب) قراءة KV `ai:jobs` كاملة بكل فتح صفحة ← حد حجم + كاش 60 ثانية بالذاكرة. (ج) استدعاء الـ DO بكل فتح ← `readGateState` بس عند `decision` مطلوب، ومهلة قصيرة. (د) `aqsa_tender_costs` بدون `company_id` ← قسم `ai_cost` لـ `admin.ai.budget` بس، ويه ملاحظة إنه شركة وحدة.

### المرحلة 2 🟡 — أفعال (كل فعل يمر بحمايته الموجودة)
| الفعل | يمر بـ | ملاحظة |
|---|---|---|
| سجّل دعوة (`m-…`) | `op.register` + `tender-register` (دالة `addManual` جديدة) | نفس تحقق `mapItem` |
| اربط مرجع (ملف، مصدر، مجلد أرشيف، مسار مصنع، كفالة، مهمة) | `op.register` + هجرة 015 | ماكو فك ربط إلا حارث |
| ادرس | نفس مسار `/suhail/document` (`op.tenders.study`، السقف، الكاش) + يربط `source_sha256` | |
| ابعث للمدير / القرار | نفس `/office/decide` (`MANAGER_PIN`) و`recordBoundDecision` | الواجهة ما تسوي قرار بنفسها |
| ابنِ الحزمة | `draft_tender_request` عبر البوابة (`startDraftViaGate`) | يرفض بدون قرار سارٍ |
| دقق | أمر مصنع `tender_check` يحمل `tender_id` (إضافة لـ `validation.mjs`) | |
| اطبع | نفس `printpath`/موافقة المدير بالتلغرام؛ وبعد STEP-UP: `requireFreshStepUp` | ماكو طباعة رسمية من الويب بدون تأكيد |
| النتيجة | `outcome()` + فحص ترتيب الانتقالات (§4) | يصلح الثغرة بـ `:56` |
- **الملفات:** `tender-workspace.mjs` (POST)، `tender-register.mjs` (`addManual`, `link`, فحص الانتقالات)، هجرة 015 REVIEW_ONLY، `validation.mjs` (حقل `tender_id` للأوامر)، `factory_agent.py` (يرجّع `tender_id` بالنتيجة).
- **الاختبارات:** كل فعل: بدون صلاحية 403؛ بدون قرار ← `built` مرفوض؛ `send_blocked` ← `submitted` مرفوض؛ ≥20% ← مرفوض ويه رسالة ماكو بيها «وزّع»؛ ربط نفس المرجع لمناقصتين ← 409؛ انتقال لورا بعد `submitted` ← 409.
- **المخاطر:** تغيير `outcome()` يكسر استعمال حارث الحالي (لازم وضع «تجاوز» لحارث بس ويتسجل بالأحداث)؛ هجرة 015 تحتاج موافقة؛ أوامر المصنع الجديدة تحتاج المصنع يتحدث من `main`.

## 7) أسئلة لحارث (قصيرة)
1. الدعوات اللي مو من المنصة (LMD، إيميل): نسجلها بالسجل برقم `m-تاريخ-…` حتى تصير إلها صفحة؟
2. المدير يشوف صفحة المناقصة كاملة لو بس الرأس والدراسة والقرار؟ (التسعير والأرشيف اليوم إلك بس.)
3. مراحل `rated/studied/decided` تتحدث لحالها من المنظومة، لو تبقى يدوي مثل النتيجة؟
4. إذا الحزمة واكفة بالمدقق (مثلاً ≥20%)، تريد زر «تجاوز» إلك، لو تبقى مقفولة لحد ما يتصلح السعر؟
5. الكفالة نربطها بالمناقصة اللي انطلعت إلها (مثل كفالة 18478)؟ لو تبقى قائمة لحالها؟
