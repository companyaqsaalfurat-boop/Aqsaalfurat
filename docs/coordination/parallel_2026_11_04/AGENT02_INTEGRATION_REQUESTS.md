# طلبات الدمج — Agent 02 / R2
**الحالة:** لا تطبيق على الملفات المحجوزة ولا نشر.

## IR-02-01 — تفعيل المسار الاختياري في خدمة AQSA LIVE (لا تفعله على الإنتاج)
- **الملف خارج الملكية:** `Aqsaalfurat-main/bot/cloudflare/aqsa-integration/service.mjs`.
- **الموضع الدقيق:** signature الخاص بـ `createLiveService` (سطر 12 بالمصدر الحالي)، أضف `r2CancelPilot=false` إلى الخيارات.
- **الموضع الدقيق الثاني:** استدعاء `createRoutes({...})` (سطر 16)، أضف `allowCancellation:r2CancelPilot`.
- **الاستدعاء من Worker:** مكان إنشاء `createLiveService` بملفات الدمج المحجوزة، مرّر `r2CancelPilot` من Flag مستقل في Staging (`SUHAIL_R2_CANCEL_PILOT === '1'`)، بحيث يكون مطفأ إذا غاب.
- **المبرر:** `routes.mjs` يرفض المسار بـ 503 `CANCELLATION_DISABLED` افتراضياً؛ لا يصبح متاحاً إلا إذا صرّح مسؤول الدمج بتفعيله بعد مراجعة الهوية/CSRF.
- **التحقق المطلوب:** اختبار HTTP Staging باختبارات owner وغير owner، طابور D1 معزول، وسباق claim/ack/cancel. لا تعتمد هذا بتلقائية على الإنتاج.

## IR-02-02 — تمثيل حالة الإلغاء بالعقد مستقبلاً (قرار اختياري)
- **المسارات المحجوزة:** `bot/cloudflare/aqsa-executor/*_REVIEW_ONLY.sql` وواجهات UI المشتركة/الـAPI.
- **الحالي بدون migration:** الإلغاء يكتب `state=failed`, `error=CANCELLED_BEFORE_START` ويعرض `cancelled:true` بالرد.
- **المطلوب من المدير:** يقرر هل يريد `cancelled` كحالة أصلية ضمن schema وواجهات المستهلكين و`SHARED_CONTRACTS_AR.md`، مع ترحيل وتوافق رجعي. **لا تغيّر schema تلقائياً.**

## IR-02-03 — قبول Windows/Staging قبل إعلان R2 مكتملة إنتاجياً
- تشغيل اختبارات إيصال PowerShell على Windows PowerShell أو PowerShell 7 مع جهاز تجريبي، وإعداد D1 Staging وحساب اختبار وصلاحيات محدودة.
- اختبارات انقطاع الشبكة بعد ACK وقبل/بعد التنفيذ، ثم نتيجة متأخرة؛ مراجعة المسودات وأذونات الملفات يدوياً.
- لا ترسل طباعة أو إصدار أو تحديث أو تشغيل مهمة مصنع فعلية بدون تصريح مستقل ومحدد.
- **المانع الحالي:** بيئة التنفيذ Linux، ولا يوجد `pwsh` ولا لابتوب Windows حقيقي.
