# INTEGRATION_REQUESTS — Agent 03 / Plan P P4+P5

هذه طلبات فقط؛ **لم أعدّل الملفات التالية**. مسؤول الدمج وحده يتخذ قرار الدمج على أحدث SHA.

## 1) ملف مشترك: `bot/aqsa-core/src/index.mjs`
- السبب: ربط `price_estimate`, `price_explain`, `price_review` بالخدمات القائمة.
- العقد المقترح: واجهات `priceEstimate({item,observations,fxRates,landedCosts,asOf})`,
  `auditPricingDecision(decision,index,asOf,item)`, و`recordOwnerCorrection(...)`.
- يجب إيقاف الواجهة بالكامل عندما `SUHAIL_PRICE_ENGINE_ENABLED=0` أو P0 غير مستوفى.
- الاعتماد: Agent 1 لمصداقية ledger وP0، Agent 2 للبحث/BOQ، مسؤول الدمج للأذونات.
- الاختبار: T01 T02 T05 T06 T07 T08 T09 T10 T11 T12 T15 T18 + regression.

## 2) ملفات Agent 2: `bot/aqsa-core/src/pricing/boq/**` و`pricing/search/**`
- السبب: مواءمة أسماء حقول BOQ/Price Observation مع `spec,brand,model,size,unit,scope_type,governorate,class`
  و`source_id,price_unit,observed_at,reviewed_at,status,version,is_estimate,price_kind`.
- عقد السعر الأجنبي المطلوب: `quote_basis:'EXW'`, landing `component_basis:'per_pricing_unit'`,
  مكونات `freight,insurance,customs,inland_transport` بمصدر وتاريخ ووحدة، ومعايرة محلية مراجَعة.
- المطلوب: تمرير مراجع أصلية مؤرخة لا مقتطفات غير موثقة أو أسعار مبنية على مجموع العطاء.
- الاعتماد: Agent 2؛ لا تعديل مني.
- الاختبار: T03/T04 عند Agent 2 + T05/T06/T10 مشتركة في staging.

## 3) ملفات Agent 1: `bot/aqsa-core/src/pricing/ledger/**`
- السبب: مصدر أدلة قابل للتحقق، تمييز الأسعار القديمة `legacy_not_verified`،
  حساب صلاحية الشركة/المستخدم وربط التصحيحات مع سجل تدقيق immutable.
- العقد المقترح: استدعاء `verifySupportingEvidence` بالـBOQ والشركة والمستند الموثق؛
  عدم إرجاع true لمجرد ID نصّي.
- الاعتماد: Agent 1 ومسؤول الدمج.
- الاختبار: T02 T09 T12 T15 T16.

## 4) D1 وACL والهجرات والواجهات — مسؤول الدمج فقط
- المسارات المحتملة: migrations حقيقية، `bot/cloudflare/worker.js`,
  `bot/aqsa-core/src/index.mjs`, route وأذونات frontend، وملفات `costing/*`.
- السبب: `createOwnerCorrectionService` يحتاج `load` tenant-scoped و`appendIfVersion`
  ذري (CAS)، سجل أحداث كامل before/after، unique `(company_id,boq_id,version/event_id)`،
  ومعاملة rollback عند فشل التزامن. ربط `authorize` بجلسة خادم ومراجعة هوية المالك.
- يجب تنفيذ إعادة احتساب مستقلة للأسعار الأجنبية والإنشائية قبل أي اعتماد داخلي.
- عقد سلامة: التصحيح يظل pending، والقرار المالي المجهول `null`، لا يتحول verified تلقائياً؛
  لا تعطيل للتدقيق ولا اعتماد نهائي آلي على العطاء.
- اختبار: concurrent correction, replay, permission denial, multi-tenant isolation،
  audit persistence, feature-flag off regression, backup/restore staging.
- لا D1 إنتاجية، ولا ACL، ولا نشر دون تصريح المالك.

## 5) ملف الخطة الأصلي والنسخة الأحدث
- الغائب من المرفق: `SUHAIL_PLAN_P_IRAQ_PRICING_AR.md` (الموجود ملخص وليس نسخة خام).
- خط الأساس المرجعي 2026-11-04 ليس نسخة Git مُثبتة، ولا commit حقيقي.
- يلزم مراجعة Plan P الأصلي، مقارنة عقود التسعير، التحقق من أحدث commit والموافقة على
  الاستمرار قبل الدمج؛ لا يجوز إحلال ZIP المرجع محل كود Codex أحدث.

## 6) بوابة الاختبارات والنشر
- اختبارات Agent 03 المحلية: PASS.
- اختبارات الجذر `npm run build` و`npm run check`/staging، والحسابات والمصادر الحية:
  NOT RUN / يجب تنفيذها مركزياً، بعد تسجيل الخط الأساسي واعتماد سياسة P0.
- `SUHAIL_PRICE_ENGINE_ENABLED=0` يبقى الافتراضي، لا ترحيل أو تشغيل إنتاجي.
