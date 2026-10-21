# تعليمات التسليم — R4 (محلي/اختبار فقط)

1. هذه نسخة مصدر مجمّعة مع إصلاحات R3 السابقة وإضافات Memory/Screen وكود R4. وليست متزامنة بالضرورة مع GitHub.
2. ابدأ بـ `npm run build && npm run check && npm run test:integration`.
3. قبل تجربة المعرفة والإشعارات: جهّز D1 منفصلة معزولة؛ طبّق ملفات SQL ذات الوسم `REVIEW_ONLY` **بعد تدقيق يدوي ونسخ احتياطي**، واستخدم أسراراً تجريبية فقط.
4. لا تنشر على Worker الإنتاج ولا تفعّل طباعة/Telegram/Push أو استدعاءات AI مدفوعة. لا تبدل DNS.
5. راجع `FINAL_INTEGRATION_REPORT_AR.md` لمعرفة النواقص الحرجة ونقطة Start التي لا تسمح بإلغاء رجعي لعمليات بدأت.
6. اختبارات browser وPowerShell المتخطاة تحتاج VM Windows ومتصفحاً حقيقياً وCloudflare staging منفصلة.

7. لوحة الإشعارات الجديدة تستدعي `GET /api/aqsa/v1/suhail/notifications?limit=15` و`GET /api/aqsa/v1/suhail/notifications/unread-count` كل 30 ثانية بعد تسجيل الدخول. و`POST .../<event_id>/read` يحتاج CSRF؛ لا تُفعل WebPush.
8. اختبارات السباق الجديدة موجودة في `tests/suhail-r4-start-race.test.mjs`، والواجهة في `tests/suhail-r4-notification-ui.test.mjs`. هذه اختبارات محلية لا تغني عن فحص جهاز Windows الحقيقي.
9. حالة التشغيل/النشر: **NO-GO** حتى إتمام بوابة التراجع وسلسلة أدلة المستندات وتجارب D1/DO/Windows الحقيقية.
