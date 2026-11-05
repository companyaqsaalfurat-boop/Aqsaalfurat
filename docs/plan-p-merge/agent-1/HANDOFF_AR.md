# تسليم Agent 1 — خطة P / P0 + P1 — 2026-11-05

## الملخّص
- **Agent:** 1 فقط. لم يُعدّل أي مسار يخص Agents 2/3/4 ولا عقود الربط المشتركة.
- **الأساس:** `SHARED/SUHAIL_REFERENCE_SOURCE_2026-11-04.zip` داخل الحزمة المرفوعة.
- **Base SHA-256 (ملف المرجع):** `b96e3e8ec8618853e714b8e75f56fab7c8a8a8a9155a08015565756a0d65b89f`
- **Base SHA-256 (`bot/laptop/factory/lmd_tender.py`):** `63d209ceae5ca0d199383cc31532b2fcd24e865bd832176a6b980f2b1b7501fe`
- **مطابقة hash manifest:** نعم؛ تم التحقق من hash ملفات `lmd_tender.py` و`lmd_reference_prices.json` و`src/index.mjs` مقابل `BASELINE_FILE_HASHES.json`.
- **Git commit SHA:** **UNVERIFIED**؛ المرجع لا يتضمن `.git` ولم يتوفر مستودع حي أحدث. على مسؤول الدمج تثبيت commit الحقيقي ومقارنة تغييرات الوكلاء قبل التطبيق.
- **ملف Plan P الخام:** **BLOCKED**؛ `SUHAIL_PLAN_P_IRAQ_PRICING_AR.md` غير موجود داخل ZIP المرفوع ولا داخل المصدر المرجعي. استُخدم ملخص المتطلبات ومصفوفة الاختبارات في `SHARED` حصراً، مع مراعاة `AGENT_1/02_UNIVERSAL_OMEGA_ORIGINAL.txt`. لا يُدّعى تدقيق الخطة الأصلية المفقودة.

## التغييرات المنفّذة
### P0: حاجز الأسعار القديمة
- فُحص `lmd_tender.py::distribute(items,total,prices)`، واستدعاؤه من `build`، وملف `lmd_reference_prices.json` ونتائج DOCX/JSON. الأرقام تُشتق من **توزيع مجموع مستهدف**، لا من بحث سوق. لا تَستعملها خطة P.
- أبقيت توقيع `distribute` وخوارزميته القديمة دون تغيير؛ صارت قائمة النتيجة `LegacyDistributedPrices(list)` مع `pricing_status='legacy_not_verified'` و`market_price_eligible=False`.
- نتائج `build` تشمل حالة التسعير و`unit_price_observations[]` الموسومة لكل بند. العرض التجاري والقسم الرابع المولّدان يحملان التحذير النصي المرئي `legacy_not_verified`.
- وحدة `src/pricing/legacy/guard.mjs` ترفض هذه البيانات إذا حاول أي مسار معاملتها كسعر سوق. `lmd_reference_prices.json` **لم يُغيَّر**، وقيمه ليست أسعاراً معتمدة.
- ملاحظة كف محولة نحو 23,000 د.ع لا تؤهّل المرجع القديم 142,850 د.ع لسعر موثَّق أو شامل للمواصفات.
- **بوابة P0 الحية:** **BLOCKED** حتى يربط مسؤول الدمج حارس القبول بكل مداخل P؛ الوحدة الحالية مستقلة وغير منشورة.

### P1: سجل مصدر وملاحظات أسعار نسخة أولية
- مصدر مسجل مع نوع ودليل؛ سعر ملاحظ مؤرخ مع العملة والوحدة والمواصفة والموقع ومطابقة المواصفة والوثيقة وحالة الثقة.
- حالات الثقة مستقلة `verified | estimate | synthetic`، والحالة التشغيلية `draft | insufficient_evidence | priced_pending_review | approved_for_internal_use`. ولا يوجد اعتماد آلي للعطاء.
- لا يوجد اختلاق أسعار ولا سحب مصادر مباشرة أو تحويل عملة/وحدة؛ المبلغ سلسلة عشرية موجبة. الأسعار الأجنبية تحتاج علامتي عدم التيقّن وكلفة الوصول المحلية.
- كشف تكرار **المصدر + نسخته + البند**: الإدخال المطابق لا يتكرر، والمختلف يفشل صراحة. تعديل السعر يطلب سبباً ونسخة متوقعة، ويحفظ التاريخ وكل الملاحظات.
- سجل تدقيق متسلسل ببصمات SHA-256 (ليس توقيعاً غير قابل للتزوير). تخزين JSON محلي ذري محمي بقفل، أو ذاكرة للاختبار. لم تُنفَّذ D1 migrations.
- الصلاحيات `authorize` ترفض افتراضياً، و`verified` أو الموافقة الداخلية تتطلب تصريح مراجعة من سياق خادم موثوق. اختبار الصلاحيات المحلي لا يثبت مصادقة Cloudflare الفعلية.
- العقود/طرق النداء مفصلة في `SOURCE_CHANGES/bot/aqsa-core/src/pricing/ledger/README.md`.

## الملفات المعدّلة/المضافة
ملف موجود عُدّل (مسموح P0):
1. `bot/laptop/factory/lmd_tender.py`

ملفات جديدة مملوكة حصراً لـ Agent 1:
- `bot/aqsa-core/src/pricing/legacy/guard.mjs`
- `bot/aqsa-core/src/pricing/legacy/README.md`
- `bot/aqsa-core/src/pricing/ledger/schema.mjs`
- `bot/aqsa-core/src/pricing/ledger/store.mjs`
- `bot/aqsa-core/src/pricing/ledger/engine.mjs`
- `bot/aqsa-core/src/pricing/ledger/index.mjs`
- `bot/aqsa-core/src/pricing/ledger/README.md`
- `bot/aqsa-core/test/pricing-ledger.test.mjs`
- `tests/test_plan_p_legacy_gate.py`

لم يُمس `bot/laptop/factory/data/lmd_reference_prices.json` ولا `package.json`، `src/index.mjs`، worker، ACL، الإنتاج، ملفات الوكلاء 2–4.

## اختبارات مُنفّذة فعلياً (راجع `TEST_LOGS/`)
| الفحص | النتيجة | الإثبات |
|---|---|---|
| `node --test bot/aqsa-core/test/pricing-ledger.test.mjs` | **PASS** — 10/10 | `node_ledger_latest.log` |
| `npm --prefix bot/aqsa-core test` | **PASS** — 55/55 بعد إضافة اختبار معرّفات الأمان | `node_core_final.log` |
| `npm --prefix bot/aqsa-core run check` | **PASS** | `core_check.log` |
| `node --check` لكل وحدات P1/P0 الجديدة | **PASS** | `node_syntax.log` |
| `python -m unittest discover -s tests -p 'test_plan_p_legacy*.py' -v` | **PASS** — 5/5، بما فيها توليد DOCX اصطناعي | `python_plan_p.log` |
| `python -m unittest discover -s tests -p 'test_lmd*.py' -v` | **PASS** — 16/16 اختبارات LMD القائمة | `python_lmd_discover_normal.log` |
| `python -S -m py_compile ...` | **PASS** | `python_compile.log` |
| `python -S scripts/safety_scan.py` | **PASS** — مسح عالي الثقة فقط، ليس ضماناً | `safety_scan.log` |
| `npm run check` (الجذر) | **BLOCKED / TIMEOUT** — لم يكتمل ضمن مهلة 60 ثانية في بيئة التنفيذ | `full_check_timeout.log` |
| `python -m unittest discover -s tests -p 'test_*.py'` | **BLOCKED / TIMEOUT** — لم يكتمل خلال 35 ثانية | `python_all.log` |
| `npm run build` | **NOT RUN** — يكتب ملفات تجميع مشتركة يملكها مسؤول الدمج | — |
| Cloudflare Staging/Live، D1 إنتاج، أسعار السوق الفعلية | **NOT RUN** — لا بيانات/صلاحيات ولا إذن نشر | — |

**تنبيه بيئي:** بداية بعض أوامر Python تطبع رسالة فشل warm-up اختيارية لخدمة spreadsheet في البيئة، لكن فحوص LMD/P0 المعنية أكملت `OK` وexit code 0. التشغيل بـ `-S` يستبعد مكتبة `python-docx` ولذلك اختبارات DOCX يُشغَّل لها Python الاعتيادي.

## تصنيف القبول T01/T02/T09/T12/T15
- **T01 (PASS LOCAL P1 / E2E UNVERIFIED):** مجموع العطاء المستهدف ليس حقلاً مدعوماً في P1؛ تغييره لا يغيّر ملاحظات الأسعار. إثبات مسار P3 النهائي يحتاج دمج الوكلاء.
- **T02 (PASS LOCAL / E2E UNVERIFIED):** 23,000 ملاحظة محصورة وموسومة `estimate` في الاختبار، و142,850 من ملف LMD يُرفض كمصدر سوق.
- **T09 (PASS LOCAL / E2E UNVERIFIED):** dedup عند نفس المصدر والنسخة والبند.
- **T12 (PASS LOCAL):** تعديل مع السبب و`expectedVersion` مع الاحتفاظ بكل الملاحظات والنسخ والسجل.
- **T15 (PASS LIBRARY / LIVE UNVERIFIED):** رفض غير المخول وفصل المراجع عن الكاتب؛ يحتاج ACL موقّع من جلسة الخادم الفعلية.
- **T16:** مسح محلي ناجح؛ لا يمكن إثبات كل مسارات السجلات والإفشاء قبل الدمج.
- **T18:** لا يوجد ربط أو تفعيل لميزة P حالياً؛ يجب تأكيد علم `SUHAIL_PRICE_ENGINE_ENABLED=0` بالخادم في الدمج.
- اختبارات T03–T08/T10/T11/T13/T14/T17/T19/T20 عبر المنظومة ليست ضمن صلاحيات Agent 1 أو لم تكتمل.

## واجهة الربط ومخاطرها
- `createPriceLedger({store,authorize,clock})`: `registerSource`, `addObservation`, `reviseObservation`, `approveForInternalUse`, `getObservation`, `getHistory`, `getSource`, `searchObservations`, `getAudit`.
- `createMemoryLedgerStore`, `createFileLedgerStore` (لا تخزين إنتاجي في Cloudflare); `assertNotLegacyMarketEvidence(record)` من `legacy/guard.mjs`.
- العقود على النمط المشترك: `boq_id_or_catalog_id`, `amount`, `currency`, `price_unit`, `source_id`, `price_kind`, `geography`, `observed_at`, `reviewed_at`, `specification_match`, `condition_flags`, `is_estimate`, `status`, `version`; إضافة `validation_status`, `source_version`, `specification`, `evidence`, `notes`.
- التوصيل الفعلي لكل الوكلاء يحتاج تثبيت schema، D1 adapter مع idempotency/CAS حقيقي وتوثيق صلاحيات reviewer وتطبيق العلم قبل أي route.
- البيانات الواقعية وأسعار السوق ومصادرها غير متوفرة في هذه الجلسة؛ لا توجد أسعار عراقية جديدة معتمدة.

## طريقة تطبيق Patch / الرجوع
1. مسؤول الدمج يراجع `INTEGRATION_REQUESTS.md` ويؤكد SHA المرجع وcommit حديثاً مطابقاً؛ لا تدمج مباشرة إلى `main`.
2. من جذر نسخة الأساس: `patch -p1 --dry-run < PATCH.diff` ثم `patch -p1 < PATCH.diff` بعد مراجعة `git status` والـdiff، أو نسخ `SOURCE_CHANGES/` فقط للمسارات المتطابقة.
3. شغّل فحوص P0/P1 أعلاه، ثم الاختبارات العامة و`npm run build` ضمن فرع دمج منفصل مع `SUHAIL_PRICE_ENGINE_ENABLED=0`.
4. الرجوع الآمن: اعكس `PATCH.diff` على الفرع قبل تفعيل أي route (`patch -R -p1 < PATCH.diff`)، دون حذف أي بيانات إنتاجية أو سجلات D1.

## أعمال محجوبة/قرارات لم يؤذن بها المالك
- لا نشر، لا تفعيل خدمات مدفوعة، لا D1 إنتاج، لا طباعة، لا إرسال عروض، لا حقن قيم سوق، لا موافقة عطاء نهائية.
- لا تثبيت سعر 23,000 د.ع عامّاً، ولا تحويل مرجع 142,850 إلى دليل موثّق.
- لا ادعاء تكامل ميداني/تسعير سوق حقيقي ولا Git commit غير موجود.
