# Agent 2 — تسليم تنفيذ P2 + P3 (2026-11-05)

## الأساس ونطاق الصلاحية
- **Base**: `SHARED/SUHAIL_REFERENCE_SOURCE_2026-11-04.zip` من حزمة التقسيم المرفقة.
- **SHA-256 للأرشيف المرجعي**: `b96e3e8ec8618853e714b8e75f56fab7c8a8a8a9155a08015565756a0d65b89f`
- **Git commit**: غير متاح؛ المرجع ZIP أرشيفي بتاريخ 2026-11-04 وليس نسخة Codex الأحدث المثبتة.
- ملف `SUHAIL_PLAN_P_IRAQ_PRICING_AR.md` الأصلي **غير موجود في الحزمة المرفوعة**؛ اعتمدت نطاق AGENT_2، عقود SHARED وUNIVERSAL OMEGA المرفق. أي تعارض مع الخطة الأصلية يُحسم عند مسؤول الدمج.
- **لا نشر**، **لا تغيير للأسعار الفعلية**، **لا بحث سوق حي**، **لا دفع أو طباعة**، **لا مساس بأكواد الوكلاء الآخرين أو ملفات wiring المشتركة**.

## الكود المنفّذ
1. `src/pricing/boq/index.mjs`: `importPricingItems(...)` يستورد مخرجات compiler وreconciler الحاليين من المرحلة H (Stage 1 / 2)، يحفظ وصف البند الأصلي، رقم البند، مصدر السطر، موضعه والصفحة إذا كانت موثقة، ويطبّع الوحدة والكمية الرقمية. الغموض يظهر كـ`null` + `review_reasons`، ولا يوجد OCR أو تسعير.
2. `src/pricing/boq/conversions.mjs`: `areaDepthToVolume` لتجربة م² بعمق 5 سم = 0.05 م³ بدون ثمن، و`convertPackageQuantity` لا يحول علبة/قطعة إلا بمعامل عدد موثق بمصدر وتاريخ؛ يرفض كسر العلبة.
3. `src/pricing/search/index.mjs`: `createPricingSearch(...)` موصلات متبدلة بإذن مصدر واضح، أولوية للعراق ثم الدولي، `timeout` و`AbortController`، حد طلبات لكل مصدر، cache مؤرخ + stale fallback موسوم، dedup وحظر تضارب المصدر/النسخة، عزل أسرار النتائج، ومقارنة محافظة للمواصفات والوحدة والنطاق والمنطقة والعملة.
4. `src/pricing/search/adapters.mjs`: `createRecordPriceConnector(...)` للمدخلات المحلية المصرح بها أو fixtures اصطناعية فقط؛ بلا شبكة أو scraping.
5. اختبارات `test/pricing-boq.test.mjs` و`test/pricing-search.test.mjs` داخل ملكية Agent 2 فقط.

**عقد الإدخال**: `importPricingItems({review, governorate, scope_type, metadata_by_boq_id})`؛ `review` من `suhail_tender_compiler_review` أو `suhail_tender_compiler_evidence_review` الحاليين، وليس نص OCR خاماً.

**عقد الإخراج**: Pricing Item حسب SHARED: `boq_id,tender_id,original_description,normalized_description,class,spec,brand,model,size,unit,quantity,governorate,scope_type,evidence_page`. حقول تدقيق إضافية `source,needs_review,review_reasons`. لا يعتمد أي بند تلقائياً.

**بحث P3**: `const priceSearch=createPricingSearch({connectors,...}); await priceSearch(item)`؛ يرجع Price Observation حسب SHARED مع `status:'draft'` دائماً، `condition_flags`, `specification_match`, `is_estimate`, `version`، ومعلومات مصدر الفشل/الكاش. لا يُنتج `Price Decision`، ولا ينفّذ تحويل العملة أو تكاليف وصول خارجية أو اعتماد نهائي.

## نتائج الاختبارات الحقيقية
| الفحص | النتيجة |
|---|---|
| `node --test test/pricing-boq.test.mjs test/pricing-search.test.mjs` داخل `bot/aqsa-core` | **PASS — 26/26** |
| `npm test` داخل `bot/aqsa-core` | **PASS — 71/71** (45 أساسية + 26 جديدة) |
| `npm run check` داخل `bot/aqsa-core` | **PASS** |
| `npm run build` من جذر المشروع | **PASS** على النسخة المرجعية المنسوخة محلياً |
| `npm run check` من جذر المشروع | **BLOCKED/INTERRUPTED** — المهلة/البيئة أوقفت الفحص قبل انتهاءه. لا يُعد PASS |
| بحث أسعار عراقي حي والتحقق من شروط المصادر | **NOT RUN** — لا مصادر أو إذن موثق للاتصال الشبكي |
| المطابقة مع `SUHAIL_PLAN_P_IRAQ_PRICING_AR.md` الأصلية | **BLOCKED** — الملف الأصلي لم يرفق |
| اختبار git commit الأحدث / staging / production | **NOT RUN** — صلاحية/مستودع غير متاح |

**مصفوفة Agent 2:** T03/T04/T05/T09/T11/T17 **PASS محلي**؛ T16 **PASS محلي** لاختبار تقليم بيانات المصادر؛ T18 **غير موصول بالإنتاج/بانتظار الدمج**. لم تُجرَ شهادة سوق أو إطلاق.

كل المخرجات في `evidence/`؛ حالات الفشل تُرجع حالة واضحة، ولا تسجل رسائل أخطاء المصادر التي قد تتضمن مفاتيح.

## المخاطر والحدود
- دليل مصدر التاريخ أو تصريح `permission` يُقدمه الموصّل؛ يجب أن يثبته مسؤول الدمج قانونياً وتشغيلياً قبل استخدام الشبكة.
- حالة المصدر القديم أو cache قديم تبقى موسومة وغير قابلة للمقارنة المباشرة. تحويلات العملة والنقل والتخليص وأحكام الثقة مسؤولية Agent 3/الدمج.
- لم تثبت الأصالة القانونية لملف BOQ لمجرد مطابقة SHA؛ نتائج H تبقى بحاجة مراجعة بشرية.
- لا تخزين دائم ولا D1 migration ضمن هذا النطاق. الكاش الحالي في الذاكرة فقط.
- تطابق محافظة/مجال/موديل/وحدة لا يعني اعتماد سعر قابل لتقديم العطاء.
- علم التسعير `SUHAIL_PRICE_ENGINE_ENABLED=0` لم يتغير؛ الوحدات معزولة ولم تُربط بالمسارات الحيّة.

## تطبيق الملفات والتراجع
من جذر نسخة **مطابقة للأساس المرجعي**، راجع SHA أولاً ثم طبّق:
```bash
git apply --check PATCH.diff
git apply PATCH.diff
cd bot/aqsa-core
node --test test/pricing-boq.test.mjs test/pricing-search.test.mjs
npm test
```
إذا كُتبت الوحدة من وكيل آخر في نفس المسار، **أوقف الدمج واعمل مراجعة تعارض** ولا تستبدل ملفات أحدث آلياً.
التراجع قبل الربط: إزالة الملفات الجديدة الستة فقط أو `git apply -R PATCH.diff`، ولا توجد ترحيلات بيانات أو نشر لاستعادته.

## إثبات تطبيق التعديل
`git apply --check PATCH.diff` و`git apply PATCH.diff` نجحا على استخراج نظيف من نفس ZIP الأساس، ثم اجتازت الملفات المضافة اختباراتها 26/26؛ السجل `evidence/patch_apply_verify.txt`.
