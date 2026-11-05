# Agent 03 — SUHAIL Plan P / P4 + P5 — HANDOFF_AR
**الحالة:** VERIFIED_LOCAL (المكتبة فقط؛ الربط والنشر NOT VERIFIED)
**تاريخ:** 2026-11-05

## خط الأساس
- المصدر المستخدم حرفياً من المرفق: `SHARED/SUHAIL_REFERENCE_SOURCE_2026-11-04.zip` ضمن حزمة خطة P.
- Base SHA256 (ZIP المصدر الداخلي): `b96e3e8ec8618853e714b8e75f56fab7c8a8a8a9155a08015565756a0d65b89f`
- لا يحتوي الأرشيف المقدم على `.git` / commit؛ **Base commit: UNVERIFIED**.
- ملف الخطة الأصلي `SUHAIL_PLAN_P_IRAQ_PRICING_AR.md` غير مرفق؛ استخدمت تعليمات `AGENT_3` وملخص SHARED فقط. يجب المقارنة لاحقاً مع الأصل.
- ملف `AGENT_3/02_UNIVERSAL_OMEGA_ORIGINAL.txt` قرئ واعتمد في قواعد التنفيذ ضمن حدود الوكيل.
- نسخة 2026-11-04 مرجعية فقط، **لا تدّعي أنها أحدث Codex/production**؛ على مسؤول الدمج مطابقة البصمات وأحدث commit قبل التطبيق.

## ما أنجزته فعلياً
- P4: مطابقة متحفظة وفق الصنف والمواصفة والماركة والموديل والقياس والوحدة والمنطقة ونطاق التنفيذ؛ رفض الاختلاف/الناقص.
- P4: أسعار منخفض/نقطة/مرتفع IQD كسلاسل عشرية، أو null عند نقص الدليل. لا اعتماد على مبلغ عطاء مستهدف.
- P4: كلفة وصول أجنبية EXW فقط بمكونات النقل/التأمين/الكمارك/النقل الداخلي لكل وحدة، صرف موثق مؤرخ، ومعايرة محلية مراجَعة. ما لا يتوفر -> null.
- P4: أعمال إنشائية بسعر تنفيذ شامل أو مكونات موثقة منفصلة، مع رفض نطاقات متداخلة تمنع تكرار النقل/المعدات.
- P5: تدقيق حتمي مستقل عن النموذج للشذوذ (>=2x أو <=نصف الوسيط)، النسخ المكررة، المواصفات/المبالغ، والمصادر القديمة.
- P5: خدمة تسجيل تصحيحات المالك بأحداث `before/after` مُؤرخة، وتزامن optimistic-locking، وhooks إجبارية للتخويل والتحقق من الأدلة والتخزين الذري.
- لا ينتج عن التقدير أو التصحيح اعتماد `verified` تلقائياً.

## قائمة الملفات الجديدة (10؛ لا تغيير لأي ملف سابق)
- `bot/aqsa-core/src/pricing/estimate/README.md`
- `bot/aqsa-core/src/pricing/estimate/construction.mjs`
- `bot/aqsa-core/src/pricing/estimate/engine.mjs`
- `bot/aqsa-core/src/pricing/estimate/landed.mjs`
- `bot/aqsa-core/src/pricing/estimate/match.mjs`
- `bot/aqsa-core/src/pricing/review/README.md`
- `bot/aqsa-core/src/pricing/review/history.mjs`
- `bot/aqsa-core/src/pricing/review/rules.mjs`
- `bot/aqsa-core/test/pricing-estimate.test.mjs`
- `bot/aqsa-core/test/pricing-review.test.mjs`

## اختبارات شُغّلت بالفعل
- `cd bot/aqsa-core && node --test test/pricing-estimate.test.mjs test/pricing-review.test.mjs` — **PASS 31/31**.
- `cd bot/aqsa-core && npm test` — **PASS 76/76** (تشمل اختبارات المشروع الموجودة).
- `cd bot/aqsa-core && npm run check` — **PASS**.
- `node --check` لكل ملفات `.mjs` الست الجديدة — **PASS 6/6**.
- `git apply --check PATCH.diff` على نسخة مجلد نظيفة — **PASS**.
- `git apply PATCH.diff` ومقارنة SHA256 محتوى كل الملفات العشرة — **PASS**.
- مقارنة محتوى الملفات الأصلية ضد المرجع: **0 ملف قائم تغير، 0 حذف**.
- T01/T02/T05/T06/T07/T08/T10/T11/T12 **PASS محلي بمدخلات اصطناعية**؛ T09 كذلك اختُبر.
- T16 (فحص أمن ومسرّبات إنتاج)، T18 (سلوك المنظومة الفعلي عند إطفاء العلم)، T19 (فحص المشروع الجذري)، وربط D1: **UNVERIFIED / مسؤول الدمج**.
- لم تُجرَ معاينة أسعار عراقية حقيقية ولا تشغيل بحث حي، ولم يُشغّل `npm run build` الجذري أو خدمات مدفوعة.

## عقد الإدخال/الإخراج
- `priceEstimate({item,observations,fxRates,landedCosts,asOf})` يرجع `Price Decision` بسلاسل IQD/`null`، حالة `insufficient_evidence`/`priced_pending_review`/`requires_review`.
- `auditPricingDecision(decision,observationIndex,asOf,item)` تدقيق محلي مُستقل لأسعار كهربائية عراقية؛ الأجنبية/الإنشائية لا تُعتمد دون تدقيق مستقل إضافي.
- `createOwnerCorrectionService({load,appendIfVersion,authorize,verifySupportingEvidence,clock})` يرجع عملية `recordOwnerCorrection` مؤرخة مقيّدة بالنسخة.
- جميع الأسعار في tests موسومة synthetic وليست أسعار السوق، ولا توجد أسعار/FX جاهزة في الكود.

## الواجهات المستدعاة فعلياً
- استيراد وحدات `pricing/estimate` و`pricing/review` مباشرة ضمن `node --test`، واختبار storage-adapter ذاكرة فقط.
- **لا wiring لواجهات سُهيل، ولا API route أو تخزين D1 فعلي**؛ موثّق في INTEGRATION_REQUESTS.
- العلم `SUHAIL_PRICE_ENGINE_ENABLED=0` لم يُعدل أو يُفعّل؛ لا تغيير بملفات التكوين.

## المخاطر والمحجوبات
- أصل Plan P غير موجود؛ لا يمكن الادعاء بأن كل تفاصيله متحققة.
- لا مصدر سوق/عملة حي مُعتمد ولا قدرة على الحكم على دقة الأسعار الفعلية.
- مصدر ZIP بلا Git commit؛ مسؤول الدمج يقارن مع أحدث مستودع قبل دمج patch.
- توثيق شروط المصدر على مستوى الوكيل ليس تحققاً من أصالة المصدر، ويتطلب ربطاً بمخزن أدلة موثوق.
- ثبات تصحيحات المالك بقاعدة بيانات حقيقية محجوب لحين `appendIfVersion` ذري وصلاحيات ACL فعلية.
- تدقيق أسعار الاستيراد والإنشاء مستقلاً قبل اعتمادها يحتاج وحدة موثوقة بيد مسؤول الدمج؛ التنفيذ الحالي يحتفظ بها قيد المراجعة.
- سياسة P0 وموافقات الاعتماد/النشر خارج نطاق الوكيل ولم تُتخذ.

## طريقة التسليم والتراجع
1. على مسؤول الدمج فحص أحدث baseline/commit ومقارنة هذا SHA والتحقق من ملكية الملفات.
2. من جذر نسخة العمل المعتمدة: `git apply --check PATCH.diff` ثم `git apply PATCH.diff` (إذا لا يوجد تضارب).
3. تشغيل اختبارات `bot/aqsa-core` ثم اختبارات الجذر وACL، دون تفعيل العلم أو النشر.
4. إن لم يتم الدمج: لا شيء مطلوب، لأنها إضافة فقط. للتراجع عن تطبيق غير مدمج: `git apply -R PATCH.diff` بعد التأكد من عدم تغييرات لاحقة على الملفات.
5. لا تفعل التسعير أو تنشر حتى حلّ طلبات الدمج واعتماد المالك.

**نتيجة التحقّق:** VERIFIED_LOCAL / NOT INTEGRATED / NOT DEPLOYED / MARKET PRICES UNVERIFIED.
