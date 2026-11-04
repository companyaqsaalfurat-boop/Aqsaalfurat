# INTEGRATION_REQUESTS — Agent 01 / R0_R1
**التاريخ:** 2026-11-04  
**الحالة:** طلبات مراجعة فقط، لم تُنفّذ في الملفات المحجوزة.

## 1 — توليد ملفات الإنتاج التجميعية بعد مراجعة التغييرات
- **المسارات المحجوزة:** `bot/cloudflare/build.py`, `bot/cloudflare/bundle_modules.py`, `bot/single/worker.js`, `bot/single/Code.gs`.
- **السبب:** `backup.mjs` صار يستورد `../r1-backup-integrity.mjs`، والنسخة الجاهزة `bot/single/worker.js` داخل ZIP لم تُعد بناؤها احتراماً لملكية مسؤول الدمج.
- **نقطة الإدراج المقترحة:** لا يلزم patch للـbuilder على الاختبار الحالي؛ `bundle_named(bot/cloudflare/aqsa-bot/index.mjs)` نجح محلياً وضم حقل `suhail.d1-backup.v1`.
- **خطوات الاختبار بعد الدمج:** `npm run build` ثم `node --check bot/single/worker.js` ثم `npm run check` و`node --test tests/agent1-r0-r1-backup-integrity.test.mjs tests/suhail-r1-backup-reliability.test.mjs tests/bot-backup.test.mjs`. راجع diff في الملفات المولّدة وأسرار الإنتاج.
- **توافق:** Envelope أضاف حقل `integrity` بدون حذف `at/tables/missing`. أي مستهلك يتطلب مفاتيح JSON الثلاثة فقط يستمر، أما مستهلك يتحقق من exact-key-set يحتاج تحديثاً.

## 2 — فرض قوة رمز R0 عند الخادم نفسه (مشروطة بموافقة مسؤول الدمج)
- **المسار المحجوز:** `bot/cloudflare/worker.js`، الدالة `async function nexusMcp(request, env, url, {r0Only=false}={})`.
- **السبب:** فاحص R0 الآن يرفض الرمز الأقصر من 32 حرفاً وredirect، لكن الـWorker نفسه لحد الآن يكتفي بوجود `MCP_R0_TOKEN`؛ هذا يسمح بتفعيل نقطة R0 برمز قصير إذا أسيء إعداد Staging.
- **تعديل مقترح عند حساب `requiredToken` وقبل مقارنة Authorization:** إذا `r0Only` وكان الرمز فارغاً أو ضعيفاً يرجع 503 بلا طباعة الرمز أو تسجيله؛ اختبارات R0 منفصلة للرمز القوي/الضعيف، وlegacy `/mcp` لا تتأثر. راجع عدم كسر أي إعداد قديم قبل الاعتماد.
- **المخاطر:** فشل ربط Staging إن لم يتم تدوير الرمز أولاً؛ لا توسع صلاحيات R0.
- **التفويض:** يحتاج قرار أمن وموافقة قبل أي تعديل مسار مشترك.

## 3 — تحقق قراءة ملف Drive نفسه وتجربة استعادة D1 على staging
- **المسارات المحجوزة:** بوابة `bot/apps-script-drive`، إعدادات Staging، أية migrations/أدوات استعادة D1.
- **السبب:** `drive.call('backup')` يرجع `id` لكن لا توجد قراءة موثّقة لنفس الملف داخل نطاق `get` الافتراضي، كما أن تجميع الجداول ليس لقطة D1 ذرّية.
- **التعديل:** بعد الموافقة، إضافة مسار مصادقة خاص بالمالك يقرأ **فقط معرّف نسخة النسخ المعزولة** من مجلد backup، مع قواعد تحقق من الوالد والهوية وعدم كشف ملفات أخرى. تنزيل الملف ثم تشغيل `verifyD1Backup` و`dryRunD1Restore` على النسخة المنزّلة. تجهيز أداة استعادة staging حقيقية منفصلة مع schema وmigration وإجراءات rollback.
- **معايير القبول:** حساب staging معزول، مصدر اصطناعي، إثبات أعداد الصفوف والبصمات والمخزن المصرح له، رفض مدير وعميل غير مفوض، اختبار تزامن cron وتكرار Drive، عدم نشر.
- **مخاطر باقية:** KV eventual consistency؛ لا قفل ذرّي للنسخ ولا ضمان transaction snapshot. يحتاج تصميم idempotency مستقل وتحديد الجداول الإلزامية وسياسة الاحتفاظ.

## 4 — إغلاق R0 على Claude الرسمي من هاتف المالك
- **المسار:** قرار دمج/تكوين Staging خارج هذه الحزمة.
- **السبب:** HTTP handshake المحلي لا يثبت دعم Claude للموصل، طريقة OAuth/SSE، أو ظهور `suhail_health` داخل محادثة الهاتف.
- **معايير القبول:** تجربة فعلية مصرح بها طبق `docs/R0_MOBILE_ACCEPTANCE_AR.md`، بدون أسرار أو مناقصات حساسة؛ سجل PASS/FAIL وقرار A/B؛ إطفاء العلم بعد الاختبار.

**لا يوجد نشر أو دمج أو تعديل للصلاحيات ضمن نتيجة Agent 01.**
