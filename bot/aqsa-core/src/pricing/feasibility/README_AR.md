# SUHAIL / Agent 04 — P6 & P7 (isolated)

هذه الوحدات غير موصّلة بالإنتاج. لا تعديل لملفات مشتركة أو مهاجرات D1.

## لماذا الوضع افتراضياً مطفأ؟
`isPriceEngineEnabled(env)` يرجع `true` **فقط** إذا وصل `SUHAIL_PRICE_ENGINE_ENABLED='1'`. يجب على **الخادم** استدعاء `requirePFeature(env)` قبل عرض/تعديل/تصدير الأسعار؛ لا يكفي إخفاء الصفحة من المتصفح. وبعدها يراجع مسؤول الدمج بوابات `rolloutDecision`.

## P6: إدخال `priceFeasibility(input)`
- `tender_id`, `version`, `as_of` (YYYY-MM-DD), `synthetic` (true/false).
- `lines[]` من عقد Pricing Item: `boq_id`, `original_description`, `class` (`electrical` أو `construction`), `spec`, `unit`, `quantity` كنص عشري، `evidence_page`, `governorate`, `scope_type` + بيانات الوصف/الماركة والموديل إن توفرت.
- `price_decision`: `selected_evidence_ids[]`, `confidence_level`, `price_unit`, `low_iqd`, `point_iqd`, `high_iqd` (نصوص أرقام دينار عراقي؛ `null` يعني غير معلوم). إذا اختلفت الوحدة يلزم `normalization:{from_unit,to_unit,factor,evidence_id}` من مصدر معروف. لا تحويل ضمني.
- `evidence[]`: سجلات `{id,source_id,observed_at,status}`؛ تُستخرج من دفتر الأدلة من الخادم، ولا تُقبل أدلة يرسلها عميل بلا توثيق. `synthetic` ينفع للتمارين فقط ولا يسمح بأي اعتماد.
- `policy:{version,source_id,categories:[{id,required}]}` **ينفذ من مصدر سياسة مالك موثقة عند التكامل**. ليس في الحزمة ملف خطة P الأصلي، ولذلك **لا توجد هنا قائمة فئات أو نسب مُختلقة**. بدون قائمة فئات صريحة تُرفض العملية.
- `extra_costs[]` سجل واحد لكل فئة معلنة، مع low/point/high IQD و `evidence_ids`، وأي `included_in_boq/overlaps_boq` يمنع المجموع. على مسؤول الدمج تثبيت منع تداخل المعدات/النقل مع أسعار التنفيذ من البيانات المصدرية أيضاً.
- `margin_assumption:{mode:'margin_on_sale'|'markup_on_cost',rate_percent,authority_id}`؛ النسبة صريحة بمصدر وبلا افتراض.
- مخرجات Financial Result: `lines,coverage,known_cost_iqd,unknown_items,total_low_iqd,total_point_iqd,total_high_iqd,margin_assumption,bid_scenarios,risks,audit,release_status`.
- كل الحسابات BigInt ثابتة 9 خانات وبالدينار؛ التدوير النهائي إلى دينار صحيح. القيمة المفقودة `null` ولا تُعامل كصفر. لا يُشتق أي سعر من مبلغ عطاء مستهدف.
- غياب بند مؤثر أو مواصفة/صفحة/محافظة/نطاق تنفيذ أو سعر غير مثبت يمنع المجموع النهائي، لكن يعرض المعلوم منفصلاً مع المخاطر.
- الحالة `priced_pending_review` لا تساوي موافقة. `reviewForInternalUse` يتطلب مالكاً مصادقاً عليه **على الخادم** وسبباً ونسخة مطابقة، ويدعم اعتماداً داخلياً فقط مع سجل مراجعة غير ممحى؛ لا يجيز عرضاً رسمياً.

## واجهة سُهيل
`bot/cloudflare/suhail-app/src/pricing-feasibility.mjs`: `mountPricingFeasibility({container,tenderId,enabled,api,ownerView})`.
مخرجات `api.load(tenderId)` هي `{result,candidates_by_boq}`. اختيار دليل/اعتماد/تنزيل يستدعي API منفصلًا (مذكور بتعليق الدالة) ويجب أن يفحص الخادم الجلسة والدور والشركة والمناقصة والنسخة؛ `ownerView` لإخفاء أدوات الواجهة **ليس ACL**. القيم تُعرض بـ`textContent` لا HTML. توصيل قائمة المناقصات والصفحة والمسارات حصراً لمسؤول الدمج.

## التصدير وG
`buildPriceExport(result)` ينتج CSV عربي UTF-8 وXLSX حقيقي 6 أوراق يحفظ رقم النسخة وينبه أنها مسودة داخلية، مع حماية صيغة الجداول من البدء بعلامات تشغيل الصيغ. `buildFactoryGReviewPacket` لا ينتج مستنداً ولا يرسل شيئاً؛ يتطلب موافقة مالك داخلية، اجتياز مدقق موثق ونفس رقم النسخة؛ يعيد بصمة SHA256 بغرض مقارنة نسخة G. مسؤول الدمج ملزم بالتحقق من الموافقات والدليل وبصمة المصدر على الخادم.

## P7 محلي
```
node --test bot/aqsa-core/test/pricing-feasibility.test.mjs
node bot/aqsa-core/src/pricing/feasibility/benchmark-cli.mjs anonymized-samples.json 2026-11-05 benchmark-result.json
```
ملف المدخلات: `{"samples":[{"case_id":"CASE_001","anonymized":true,"input":{...},"expected_cost_iqd":"..."}]}`. يجب أن يكون المرجع مستقلاً ومجهول الهوية. التقرير لا يطبع المحتويات السرية، ولا يقول إن السوق العراقي دقيق. `rolloutDecision` يفرض بوابات P0 والدمج وT19 وT20 والصلاحيات والعينة المحلية وموافقة المالك وتجربة الرجوع؛ الرجوع من خلال تعطيل علم التشغيل وإزالة المسارات الجديدة.

## ملاحظة مهمة
`SUHAIL_PLAN_P_IRAQ_PRICING_AR.md` الأصلي غير موجود داخل ZIP وفق `START_HERE_AR.md`؛ يلزم تسليمه لمسؤول الدمج قبل اعتماد فئات التكلفة. المصدر هنا نسخة مرجعية بتاريخ 2026-11-04 وليست commit مستودع حي.
