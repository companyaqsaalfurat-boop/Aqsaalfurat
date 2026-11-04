# سُهيل — R2: إلغاء آمن قبل بدء تنفيذ مهمة الجهاز (محلي فقط)

**النطاق:** AQSA LIVE / D1 + MemoryStore + Executor، بلا طابور KV جديد وبلا تشغيل جهاز حقيقي.
**الحالة:** إضافة معطّلة افتراضياً، تحتاج مراجعة مسؤول الدمج وStaging قبل أي تفعيل.

## شنو تغيّر؟
- صار مسار اختياري `POST /api/aqsa/v1/jobs/{job_id}/cancel` مع جسم `{}`، يحتاج جلسة إنسان موثّقة، Origin/CSRF متحققين بالنظام القائم.
- صاحب المهمة أو مالك الشركة فقط يقدر يلغيها. المستخدم الآخر يحصل `404` حتى ما يعرف معرفات مهام غيره.
- الإلغاء مسموح بحالات `approval_required`, `queued`, `offline`، أو `running` **إذا ما انكتب ACK بعد**.
- إلغاء الطلب يصير ذري قدر الإمكان على صف المهمة في D1، ويمنع ACK القادم من قبول نفس lease. الموافقة المعلّقة تُرفض وتسجّل بالسجل.
- إذا الجهاز أقرّ بالعمل (`ack_at` موجود): **يرفض الإلغاء بـ `409 CANCELLATION_REQUIRES_RECONCILIATION`**؛ ما نعرف إذا الإجراء أثّر بالفعل، ولا يوجد إرسال أمر وقف خطر أو إعادة تنفيذ.
- الإلغاء المتكرر يرجع نفس النتيجة بدون تغيير جديد.
- وضع `allowCancellation=false` هو الافتراضي؛ لا توجد واجهة أو جهاز حقيقي فعّال تلقائياً.

## التوافق وعقد الرد
مخطط D1 الحالي يقبل حالات `received|approval_required|queued|running|completed|failed|offline` فقط.
ما غيّرنا migrations المحجوزة لمسؤول الدمج. لحد إصدار عقد جديد، الإلغاء **يُمثّل كالتالي**:
```json
{"job_id":"job-synthetic-id","state":"failed","cancelled":true,"error":"CANCELLED_BEFORE_START"}
```
هذا **ليس** فشل تنفيذ: `error` هو السبب الدقيق. عرض حالة `cancelled` مستقلة يحتاج اعتماد migration وعقود لاحقاً.
المسار يؤثّر فقط على المهمة المحلية المصرّح بها، مو على الطباعة أو ملف سبق تنفيذها.

## اختبارات نفذت محلياً
- `node --test tests/agent2-r2-execution.test.mjs`
- `node --test tests/agent2-r2-execution.test.mjs tests/factory-device.test.mjs bot/cloudflare/aqsa-executor/test/executor.test.mjs bot/cloudflare/aqsa-executor/test/security.test.mjs bot/cloudflare/aqsa-executor/test/suhail.test.mjs`
- `node --test tests/aqsa-adapter-ps.test.mjs` — على Linux يتجاوز اختبارات Windows لأن `pwsh` غير مثبت.

تختبر: طلب اصطناعي موقّع، claim/ACK/result، رفض التوقيع الفاسد وnonce المعاد، رفض تنفيذ غير allowlisted، منع الإلغاء بعد ACK، عدم إعادة محاولة side effects، وتسوية نتيجة جهاز متأخرة من حالة uncertain. D1 يجري على Node SQLite محلي بمعامل متوافق؛ ليس قاعدة Cloudflare حقيقية.

## قبول الدمج (لا تنفذ على الإنتاج)
1. مسؤول الدمج يضيف وسيط `r2CancelPilot=false` في `createLiveService` بـ `bot/cloudflare/aqsa-integration/service.mjs`، ويمرره إلى `createRoutes` كـ `allowCancellation:r2CancelPilot`.
2. في إنشاء خدمة AQSA LIVE من Worker الحالي، ربط `r2CancelPilot` بـ flag staging مستقل (`SUHAIL_R2_CANCEL_PILOT === '1'`) يبقى **صفر** افتراضياً.
3. اختبار CSRF, Origin, owner/user isolation، وتوجيه المسار على Worker بعد البناء، في Staging مع D1 معزولة.
4. اختبار حدّ السباق بين claim/ACK/cancel على staging وعلى ويندوز حقيقي، ومراجعة إيصالات PowerShell؛ منع الطباعة أو تثبيت الوكيل بلا إذن.
5. اتخاذ قرار منفصل إن كان مطلوباً state `cancelled` ضمن schema وعقود الأجهزة؛ لا تطبق migrations من وكيل R2.

## حدود التحقق
- ماكو تشغيل لابتوب Windows فعلي، طباعة، نقل ملفات تجارية، نشر Cloudflare أو Staging.
- اختبارات PowerShell المتكاملة متجاوزة بسبب عدم توفر `pwsh`؛ لا تنحسب تحقق أجهزة.
- `agent.ps1` الحالي يستخدم إيصالاته المسبقة ومهلات D1 القائمة، ولم يتم تغييره.
