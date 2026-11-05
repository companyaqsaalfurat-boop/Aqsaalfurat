# INTEGRATION_REQUESTS.md — Agent 04 (لا تغييرات مشتركة نُفّذت)

## أولوية 0 — إثبات الأساس والسياسة
1. الحصول على `SUHAIL_PLAN_P_IRAQ_PRICING_AR.md` الأصلي من المالك؛ ZIP يصرّح أنه غير مرفق. تحديد قائمة **فئات التكلفة الحصرية** وقواعد التداخل وعدم إضافة نسب أو مبالغ افتراضية.
2. إثبات Git base commit الحالي لجميع الوكلاء ومقارنة SHA الملف المرجعي (`b96e3e8ec8618853e714b8e75f56fab7c8a8a8a9155a08015565756a0d65b89f`) مع Codex الأحدث؛ عمل rebase آمن بعد استلام 1/2/3.
3. دمج حاجز P0 الخاص بمنع تلويث أسعار السوق بناتج `distribute()` القديم من Agent 1 قبل أي استعمال.

## أولوية 1 — البيانات والعقود
4. توحيد `Pricing Item/Price Decision/Price Observation` مع Agent2/Agent3. P6 يتوقع `low_iqd,point_iqd,high_iqd` للسعر لكل وحدة (سلاسل نصية)، `price_unit`، `selected_evidence_ids`، `confidence_level`; evidence registry يراعي تاريخ الرصد ومصدره، ووحدة BOQ الأصلية، المحافظة، scope، صفحة الأصل، المواصفة.
5. تغذية `policy:{version,source_id,categories:[{id,required}]}` من سياسة رسمية موثقة (لا من اختيار المتصفح). إذا السعر التنفيذي يشمل النقل/المعدات، يجب تزوده بتعيين `included_in_boq` أو `overlaps_boq` على فئات التكاليف المكررة وتدقيق عدم التداخل قبل الإقرار. المطلوب قواعد **غير متداخلة** مثبتة طبق Plan P.
6. يجب إثبات تحويل الأسعار الخارجية وصرف العملة وتطبيع الوحدات upstream؛ P6 يستقبل **IQD فقط** ولا يقوم بمطابقة سوق أو صرف أو تخمين.

## أولوية 2 — ربط صلاحيات الواجهة
7. مسؤول الدمج وحده يعدّل `bot/aqsa-core/src/index.mjs`, worker, app HTML والروابط والـACL. خلف feature flag `SUHAIL_PRICE_ENGINE_ENABLED=0` افتراضياً، أضف route مصادقاً ومحصوراً بشركة/مناقصة باستخدام `requirePFeature(env)`.
8. صِل `mountPricingFeasibility` داخل صفحة المناقصة بعنوان «التسعير والجدوى». `api.load(tenderId)` يرجع `{result,candidates_by_boq}`؛ `api.selectEvidence`, `api.review`, `api.download` تعيد المصادقة على الخادم وتستخدم expected_version لمنع السباق.
9. لا ترسل `server_authorized` من المتصفح كحقيقة؛ خادم الـACL فقط يحسبه. اعرض الدلائل/فترات الرصد/الصفة الاصطناعية، وتأكد أن المصدر المختار يعود إلى البند المقيّد بنفس شركة المستخدم. خزّن audit append-only ونسخ القرارات السابقة في backend.

## أولوية 3 — منع الحزم الرسمية قبل التحقق
10. واجهة تنزيل CSV/XLSX تستدعي `buildPriceExport` **على الخادم** من النتيجة المسترجعة من قاعدة موثوقة؛ لا تُرسِل نتيجة يُنشئها العميل. شغّل scanner لحقن CSV وحفظ اسم النسخة.
11. صِل `buildFactoryGReviewPacket` **بعد** موافقة مالك للاستخدام الداخلي، نجاح المدقق المرتبط بنفس `pricing_version`، والتحقق من SHA-256 على الخادم. لا تمارس إرسال/طباعة/تقديم أي عطاء اعتماداً على packet وحده.

## أولوية 4 — بوابات P7 الواقعية
12. أعد `npm run build`, `npm run check`, جميع اختبارات Python وT01–T20 مع سجلات كاملة؛ الفحص الشامل وPython لم يثبتا في بيئة الوكيل بسبب timeout.
13. شغّل harness ضد عينات **معماة مستقلة حقيقية** بتفويض من المالك، واحسب الأخطاء بحسب نوع بند/منطقة؛ الأرقام الصورية المقدمة هنا ليست سوقاً.
14. صِل خطة rollout/rollback وراقبها فعلياً بمراجعة إنسانية؛ بوابات `rolloutDecision` تتطلب `P0_guard`, `all_agents_merged`, `T19_build_check`, `T20_version_consistency`, `acl_verified`, `iraqi_live_sample_verified`, `owner_approval`, `rollback_rehearsed`.

## حدود صلاحيات
لم أعدّل أي ملف مشترك. لا تغييرات على D1 الفعلية أو أي إنتاج، ولا أية مفاتيح أو خدمات مدفوعة.
