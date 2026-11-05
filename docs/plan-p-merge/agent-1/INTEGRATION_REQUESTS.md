# AGENT 1 — INTEGRATION_REQUESTS — 2026-11-05

هذه طلبات لمسؤول الدمج فقط، **ليست تعديلات مطبقة** خارج ملكية Agent 1.

## طلبات إلزامية قبل تفعيل P
1. **P0 أولاً (P0_GATE_REPORT_AR.md):** في نقاط إدخال `src/index.mjs` وroutes المشتركة ومحرك `costing` والفاحص/المصدّر الجديد، استدعِ `assertNotLegacyMarketEvidence(record)`، واحظر أي `legacy_not_verified` أو `lmd_reference_prices.json` أو `distribute()` من تصنيف verified. تجنب استيراد مصفوفات `unit_prices` الخام المعزولة من نتائج LMD. راجع أي callsites جديدة ظهرت بعد هذا الـbaseline.
2. **العلم مطفأ افتراضياً:** نفّذ حماية `SUHAIL_PRICE_ENGINE_ENABLED === '1'` *بعد المصادقة* وعلى خادم Suhail/Worker. القيمة الافتراضية = `0`. لا يتغير سلوك H/A/D/G عند تعطيله.
3. **تثبيت عقد البيانات المشترك:** راجع `src/pricing/ledger/README.md` مع Agents 2/3. توحيد `validation_status` (الثقة) و`status` (تدفق المراجعة)، و`null` للمجهول، و`source_version` لعدم ازدواج المصدر. أي mapping من `Price Observation` يجب أن يحفظ `evidence` و`notes` والنسخ التاريخية.
4. **مصادقة الخادم/ACL:** مرّر `actor` من جلسة مشفّرة وموثوقة، وليس من JSON من المتصفح؛ اربط `authorize(actor,action,resource)` بهوية المالك والمراجعين المسجّلين. امنع غير المخول من `write_observation`, `review_observation`, `approveForInternalUse`. P1 يرفض افتراضياً.
5. **D1 adapter/migration وعزل الشركات:** Agent 1 أضاف file/memory stores محلياً فقط. نحتاج مداولات D1 ذرية مع `expectedRevision` أو CAS، tenant/company scoping، سجل تدقيق لا يمحى، صلاحيات قراءة/حذف/نسخ احتياطي. لا تُطبّق migrations إنتاجياً دون إذن.
6. **ربط الوكلاء:** Agent 2 يستعلم عن المرشحات والملاحظات عبر `searchObservations` بعد ACL. Agent 3 يختار الأسعار بوثائق مطابقة وFX/وحدات مسجلة لا عن سعر من العطاء. Agent 4 يطبّق موافقة بشرية إضافية قبل أي طباعة/تصدير. لا تصدر تلقائياً.
7. **بوابة QA مدمجة:** أعد اختبارات T01/T02/T09/T12/T15 بعد الربط مع Agent 2/3/4، مع T16/T18/T19/T20. شغّل `npm run check` و`npm run build` في فرع دمج مؤقت؛ محاولتا Python-full وroot-check الحالية تجاوزتا المهلة، فلا تعتبرهما PASS.

## محتاج من المالك/مسؤول الدمج
- `SUHAIL_PLAN_P_IRAQ_PRICING_AR.md` النسخة الأصلية غير موجودة بالـZIP الحالي. المقارنة النهائية مع خطة P الأصلية **BLOCKED**.
- commit SHA حقيقي للمصدر الأحدث من المرجع (لا توجد `.git` في ZIP المرجعي). تأكّد من rebase قبل التطبيق.
- مصادر أسعار عراقية موثّقة، وثائق شركتهم المسموح استعمالها، مراجعين مخولين، وسياسة retention/backup لـD1. ولا اعتماد أسعار قبلها.

## ملفات **لم** تُعدل
`AGENTS.md`, `CLAUDE.md`, `package.json`, lockfiles, `bot/aqsa-core/src/index.mjs`,
`bot/aqsa-core/src/costing/**`, `bot/cloudflare/worker.js`,
`bot/laptop/factory/data/lmd_reference_prices.json`، وجميع ممرات Agents 2–4.

لا deploy، لا merge، لا تغيير إنتاجي.
