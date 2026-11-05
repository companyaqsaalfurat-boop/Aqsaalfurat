# Agent 04 — HANDOFF_AR.md — P6 + P7 (تجهيز)

- **Agent:** 04.
- **Base SHA:** `b96e3e8ec8618853e714b8e75f56fab7c8a8a8a9155a08015565756a0d65b89f` لـ ZIP المرجعي 2026-11-04، **ليس** Git commit. تأكيد commit أحدث مع مسؤول الدمج لازِم.
- **تاريخ الفحص:** 2026-11-05.
- **نطاق P المنجز:** P6 محرك حسبة السيناريوهات من قرارات سعر موثقة وأدلة لكل بند، نسب هامش/زيادة منفصلة، حالات ثقة وسجل مخاطر، CSV/XLSX داخلي، حواجز مراجعة المالك، ملف تسليم مراجعة إلى G بعد تدقيق ورقم نسخة؛ P7 benchmark محلي + خطة تشغيل/رجوع مقفلة.
- **الملفات المضافة:** 7 ملفات في `SOURCE_OVERLAY/` كلها ضمن ملكية Agent 04؛ لا تعديل على ملف قائم ولا مسار وكيل آخر. تفاصيلها `FILE_MANIFEST.json`.
- **الإدخال:** Pricing Item, Price Decision مع range IQD، سجل أدلة مُحمَّل من خادم موثوق، cost policy صريح مع فئات معتمدة من خطة P، extra costs، margin assumption بموافقة. مبلغ العطاء المستهدف ليس مدخلاً.
- **الإخراج:** Financial Result مع 3 سيناريوهات، null عند النقص، known subtotal منفصل، المخاطر، audit، status؛ تصدير داخلي يحمل `version`، packet بصمة مصدر للمدقق والمصنع G (لا مستند رسمي).
- **الاستدعاءات المنفذة:** `priceFeasibility`, `reviewForInternalUse`, `buildPriceExport`, `buildFactoryGReviewPacket`, `runLocalBenchmark`, `rolloutDecision`, `benchmark-cli`، `pricingViewModel`; HTML/route ليسا موصولين.
- **نتائج الاختبارات:** راجع `QA_REPORT_AR.md`؛ 17/17 جديد و62/62 انحدار، `npm run build` PASS؛ `npm run check` وPython TIMEOUT.
- **المحجوب:** أصل خطة P وفئات التكلفة الرسمية، المستودع الأحدث، عقود Agent1–3 بعد الدمج، مدقق الإنتاج، ACL/D1 ومصادر بيانات السوق العراقية المتحققة، حزمة نهائية حقيقية.
- **الأمان:** العلم `SUHAIL_PRICE_ENGINE_ENABLED=0` افتراضياً؛ بيانات synthetic لا يعتمدها المالك؛ لا دفعات ولا إنتاج ولا نشر؛ تحتاج مراجعة مصدر/نسخة على الخادم.
- **ملفات الإثبات:** `TEST_LOGS/`, `SYNTHETIC_DEMO/`, `PATCH.diff`, `QA_REPORT_AR.md`, `FILE_MANIFEST.json`.
- **قرارات لم يأذن بها المالك ولم تنفذ:** تشغيل في الإنتاج، اعتماد أسعار، إضافة فئات التكلفة، طلب خدمات مدفوعة، أي إرسال/طباعة أو نشر.
- **التطبيق:** تأكد من SHA وcommit جديد متوافق، افحص `git apply --check PATCH.diff` ثم `git apply PATCH.diff` على نسخة منفصلة؛ لا تدمج main أو تعطل الخدمات.
- **التراجع:** إعادة `SUHAIL_PRICE_ENGINE_ENABLED=0` وحجب ربط الصفحة/المسارات الجديدة؛ إذا لم تكن الملفات مدمجة يكفي حذف الملفات الجديدة أو `git apply -R PATCH.diff` في نسخة اختبار.
