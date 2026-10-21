# تسليم التكامل المحلي — سُهيل V2

**هذا ليس إصدار إنتاج ولا PR على GitHub.** فرعا Memory وScreen وملفات مراجعاتهما غير موجودة ضمن الحزم المرفوعة. الأرشيف الأساسي Round 2 وليس إثباتًا لشجرة R3 الفعلية.

## لتشغيل المعاينة المعزولة
```bash
npm run build
npm run check
npm run test:integration
SUHAIL_DEV_BRAIN_V2=1 npm run live:dev
```
افتح `http://127.0.0.1:4173/` وسجل دخول *DEMO* فقط طبق تعليمات خادم التطوير (رمز DEMO موجود داخل `scripts/aqsa-live-dev.mjs`؛ لا تستخدم أي PIN للشركة). المعاينة تخدم بيانات اصطناعية، وليس مستندات أو مناقصات إنتاجية. إذا كنت على Windows PowerShell نفّذ `$env:SUHAIL_DEV_BRAIN_V2='1'; npm run live:dev`.

## نطاق الجسر
- على الـWorker الحقيقي: لا يمكن تفعيل الواجهة الجديدة دون `SUHAIL_BRAIN_V2_ENABLED='1'` و`SUHAIL_ASSISTANT_V2_BRIDGE_ENABLED='1'`.
- على الإنتاج اتركهما OFF لغاية فحص R3 وقاعدة Git وفرع Screen V2.
- الإشعارات لا تُفعَّل برفع العلم وحده؛ `VerifiedRecordResolver` وD1 migration وخريطة ACL غير متاحة.
- لا API مدفوعة ولا Telegram delivery ولا طباعة ولا submit ولا device mutation.

## ملفات الدمج
- `bot/cloudflare/aqsa-integration/suhail-v2.mjs`: brain/notifications داخل خدمة المصادقة.
- `bot/cloudflare/aqsa-integration/service.mjs`: additive route composition وbridge اختياري.
- `bot/cloudflare/aqsa-integration/worker.mjs`: feature flags آمنة.
- `bot/cloudflare/suhail-brain`: Brain V2 وفلترة النتائج الفعلية.
- `bot/cloudflare/suhail-notifications`: محرك مستقل موجود لكن delivery off.
- `bot/cloudflare/aqsa-live/tenders.*` و`src/tenders-*`: قراءة المناقصات.
- `tests/suhail-v2-integration.test.mjs`: فحوص اتصال ومصادقة وتسلسل مصدر اصطناعي.
- `docs/aqsa-next/FINAL_INTEGRATION_REPORT_AR.md`: تقرير الاعتماد المطلوب.

## على المراجع قبل أي PR
1. clone حقيقي لـ `learned16/Aqsaalfurat` وقراءة `git merge-base` للفروع الأربع، ومراجعة كل diff.
2. مراجعة التوافق مع إصلاحات R3، خاصة receipts و`skip/ACK` وD1 وآثار Windows.
3. نسخ D1 ومخطط ترحيل staging فقط، ثم اختبارات browser/Windows/DO الحقيقية.
4. لا Merge إلى main ولا نشر worker ولا تعديل DNS دون توقيع المالك.
