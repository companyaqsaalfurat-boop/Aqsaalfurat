> **مجمّد — شوف docs/ROUNDS_R16_R21_DECISION_AR.md**

# سُهيل R19 — ربط لابتوب المراجعة ولابتوب تجهيز الطباعة (Pilot غير منشور)

**التاريخ:** 27 أكتوبر 2026  
**الحالة:** تنفيذ تجريبي محلي، بدون نشر أو تشغيل أجهزة الشركة.  
**الأساس:** أرشيف R18 المستلم، مع الحفاظ على R16/R17/R18.

## النطاق المنفذ
- شاشة `/api/aqsa/v1/r19/console` تتطلب **جلسة مالك AQSA LIVE**. واجهة لإنشاء مسودة كتاب محدد الحقول، عرض الحالة، تنزيل Word، والموافقة على **نقل الملف**.
- طابور D1 مستقل `suhail_r19_jobs`، مفاتيح idempotency لكل مستخدم، claim ذري، مهلة lease خمس دقائق، وتحوّل حالات الانقطاع إلى `*_uncertain` بدلاً من إعادة تشغيل مهمة غير مؤكدة.
- جهاز مراجعة موثّق HMAC يعمل كمحرك مسودات R16 محدود: الجهة + الموضوع + النص → Word غير معتمد. لا يشغّل نص الطلب كأمر نظام ولا يضيف حقائق تجارية.
- الملف Word يُرفع إلى R2 خاص (حد 8MB) ويحفظ SHA-256، ويمكن تحميله للمراجعة من جلسة المالك.
- بعد أن يفتح المالك Word ويفحصه، يوافق على SHA-256 نفسه. عندها فقط يمكن **لجهاز آخر** بهوية printer منفصلة استلام الملف، التحقق من SHA-256، ووضعه في مجلد تجهيز مستقل `printer_staging`.
- **ليس برنامج طباعة:** لا يوجد أمر للطباعة في سكربت R19. `printer_staged` = تم الاستلام والتجهيز، وليس `printed`.
- الأسرار لا تُكتب في المستودع؛ يوجد Secret مختلف لكل جهاز يقرأه العميل من ملف محلي بصلاحيات مستخدم ويندوز المخصص.

## المتطلبات لتجربة Staging فقط، لا الإنتاج
1. تجهيز بيئة AQSA LIVE Staging تعمل بمصادقة الجلسات، D1 وقيمة Origin صحيحة. عدم تغيير Worker الإنتاجي.
2. مراجعة وتطبيق migration **محلياً/على قاعدة staging فقط**:
   `bot/cloudflare/suhail-r19/suhail_r19_001_REVIEW_ONLY.sql`
3. إعداد مخزن R2 خاص غير عام وربطه كـ binding باسم `SUHAIL_R19_BUCKET`.
4. ضبط Flags/Secrets على بيئة staging لا داخل الكود:
   - `SUHAIL_R19_PILOT=1`
   - `SUHAIL_R19_REVIEW_DEVICE_ID` و `SUHAIL_R19_REVIEW_SECRET`
   - `SUHAIL_R19_PRINTER_DEVICE_ID` و `SUHAIL_R19_PRINTER_SECRET`
   - معرفان مختلفان وأسرار مستقلة لا تقل عن 32 حرفاً، وغير مساوية لـ OFFICE_PIN أو أي مفاتيح نظام.
5. دخول مالك الشركة إلى AQSA LIVE ثم فتح `/api/aqsa/v1/r19/console` على نفس الأصل.
6. على لابتوب المراجعة، بعد تثبيت Python و`python-docx` وتوفير ملف secret محفوظ بصلاحيات ضيقة:
   ```
   python bot\laptop\r19_pilot_agent.py --role review --server https://STAGING_DOMAIN --device-id REVIEW_ID --secret-file REVIEW_SECRET_FILE --out R19_OUTPUT_DIRECTORY --once
   ```
7. أنشئ كتاب تجريبي، ثم نزل Word وراجع النص والبصمة. وافق على **نقل** البصمة من شاشة R19.
8. على جهاز الطابعة، شغّل عميل R19 بهوية مختلفة:
   ```
   python bot\laptop\r19_pilot_agent.py --role printer --server https://STAGING_DOMAIN --device-id PRINTER_ID --secret-file PRINTER_SECRET_FILE --out R19_OUTPUT_DIRECTORY --once
   ```
   يظهر الملف داخل `R19_OUTPUT_DIRECTORY\printer_staging\JOB_UUID.docx` فقط. **لا تستعمل مجلد الطباعة المراقب كـ R19_OUTPUT_DIRECTORY.**
9. افحص حالتي الجهازين، Word الناتج، البصمة، ووجود أي طباعة غير مقصودة. أوقف أي اختبار فوراً عند اختلاف الملف أو فشل المصادقة.

> التشغيل المستمر بدون `--once` يفعّل polling كل 15 ثانية. لا تنصّبه كخدمة ويندوز أو مهمة مجدولة قبل مراجعة الأمن وتجربة الأجهزة المادية.

## عقود واجهة R19
**Browser + session CSRF + owner only**
- `POST /api/aqsa/v1/r19/jobs`: `{request_id:UUID, recipient, subject, body}`.
- `GET /api/aqsa/v1/r19/jobs/{id}`: الحالة وبصمة Word.
- `GET /api/aqsa/v1/r19/jobs/{id}/download`: Word للمراجعة؛ يتأكد من SHA-256 عند التنزيل.
- `POST /api/aqsa/v1/r19/jobs/{id}/approve`: `{sha256}`؛ ترخيص **نقل الملف فقط**.

**Agent signed HMAC SHA-256، مقيّد الدور والجهاز:**
- `POST /api/aqsa/v1/r19/device/claim`: `{}` → مهمة واحدة ومهلة.
- `POST /api/aqsa/v1/r19/device/upload`: Word بايتات خام من جهاز المراجعة بعد claim، مع ترويسات رقم المهمة والـlease.
- `POST /api/aqsa/v1/r19/device/fetch`: جهاز الطباعة فقط بعد الموافقة.
- `POST /api/aqsa/v1/r19/device/staged`: جهاز الطباعة يثبت استلام نفس SHA-256.
- `POST /api/aqsa/v1/r19/device/fail`: إبلاغ خطأ قبل انتهاء المهلة.

رسائل الجهاز موقّعة: `POST + '\n' + path + '\n' + sha256(body) + '\n' + timestamp + '\n' + nonce`. تُرفض التواقيع الخاطئة، النونس المكررة، والفارق الزمني أكثر من دقيقتين.

## ما ليس جاهزاً بعد
- R19 الحالي **مسار كتاب Word نصّي فقط**؛ لا ينفّذ مناقصة R18 كاملة عبر الموقع، ولا يحمّل مرفقات PDF/Excel للمناقصة من الويب لهذا المسار.
- لا PDF preview تلقائي داخل شاشة R19، ولا round-trip التعديل الكامل R17 عن بُعد.
- لا استدعاء R18 pipeline تلقائياً من هذا الطابور؛ يظل R18 Pilot محلياً كما كان.
- لا اختبار حقيقي على ويندوز أو شبكة الشركة أو الطابعة، ولا تحقق أمني مستقل كامل.
- ليس نظام طباعة: الانتقال من `printer_staged` إلى أمر طباعة فعلي يحتاج موافقة مصممة، Printer allowlist، تحديد عدد النسخ، سجل موافقات، ومراجعة جهازية مستقلة.
- لا ضبط لعمر الملفات وretention policy لـR2 في هذه النسخة. يجب إعداد دورة حياة التخزين قبل الإنتاج.
- عند `review_uncertain` أو `printer_uncertain` يتطلب الأمر **مصالحة بشرية** وليس إعادة تشغيل تلقائية.
- تنفيذ R19 مفصول بالكامل خلف Flag؛ عند غيابه أو نقص إعداداته لا تعمل المسارات الجديدة.

## فحوص التسليم المحلي
- `node --test tests/suhail-r19-two-laptop.test.mjs tests/suhail-r19-d1.test.mjs tests/suhail-r19-http-agent.test.mjs`
- `node --check bot/cloudflare/suhail-r19/routes.mjs`
- `npm run build` يولّد Worker محلياً فقط.
- فحص العقود القديمة في R16/R17/R18 والاختبارات المتعلقة بمحرك التنفيذ.

**قرار الجودة:** تجربة staging فقط مع مستندات اصطناعية؛ **NO-GO للإنتاج الرسمي أو الطباعة/تقديم العطاءات**.
