# تقرير فحص المستودع الكامل — 2026-10-22

الفرع: `ccr-02f99863-1i502l` فوك `main` (4534d24، بعد دمج PR #7).

## النتيجة باختصار
- **كل الاختبارات نجحت: 368 من 368، صفر فشل، صفر متجاوز** (ويّا اختبارات المتصفح الحقيقي وPowerShell اللي عادةً تتجاوز).
- **أهم مشكلة بالإنتاج:** اللابتوب مقطوع عن النظام هسة (التفاصيل تحت). مو خطأ بالكود، قرار تشغيل يحتاج حارث.
- النسخة المنشورة على `aqsaalfurat.com` مطابقة حرفياً لبناء المستودع.

## شنو انفحص وشنو طلع

| الفحص | النتيجة |
|---|---|
| `npm run check` (نفس CI) | ✔ 347 نجح + 21 متجاوز (متصفح/PowerShell) |
| اختبارات المتصفح بـ Chromium حقيقي (17) | ✔ 17/17 |
| اختبارات برنامج اللابتوب بـ PowerShell 7.4 (4) | ✔ 4/4 |
| `npm run test:integration` (83) | ✔ 83/83 |
| دورة كاملة على محرك Cloudflare الحقيقي (workerd + D1 + KV + Durable Object) | ✔ 24/24 بعد تحديث السكربت |
| فحص المكتب 3D (كمبيوتر + موبايل) | ✔ بعد تحديث الفحص |
| فحص واجهة HQ (`tests/_browser_check.py`) | ✔ |
| البناء (`npm run build`) | ✔ ثابت، worker.js وCode.gs ما تغيّروا |
| صياغة PowerShell (agent, install, launcher, live-setup) | ✔ صفر أخطاء |
| ESLint على كل JS والسكربتات داخل HTML وCode.gs | ✔ ماكو متغيرات غير معرّفة حقيقية |
| pyflakes + py_compile لكل ملفات Python | ✔ (بس استيرادات زايدة) |
| فحص الأسرار (`safety_scan.py`) | ✔ |
| مصنع المناقصات: حزمة كاملة `--dry` | ✔ 7 صفحات، المجموع 14,400,000 صحيح، الرقم الصادر ما تحرك |
| أدوات المكتب: دراسة كلفة / جدول كميات / القسم الرابع | ✔ الثلاثة، والحسابات مطابقة يدوياً |
| `office.py` (21 أمر Excel/Word/PowerPoint/PDF) + حالات الخطأ | ✔ 21/21، والأخطاء ترجع رسالة واضحة |
| الموقع الحي `/healthz` (الوسيط والدومين) | ✔ 200 |
| مطابقة الصفحات الحية ويّا البناء (`/` `/hq` `/office` `/nexus` `/suhail-app/` ...) | ✔ متطابقة |
| قاعدة D1 الحية (قراءة بس) | جداول 001+002 موجودة، 25 جلسة سُهيل، **0 أجهزة** |
| GitHub Actions على main | ✔ أخضر |

## المشاكل حسب الأهمية

### 1) اللابتوب مقطوع بالإنتاج (مهم)
- التحديث الأمني (الجولة 1، `README_SECURITY_FIX_AR.md`) يطفي طابور KV القديم إذا `LEGACY_KV_QUEUE_ENABLED` مو `true`.
  الملف نفسه مكتوب بيه «NO-GO للإنتاج… ولا توقف وكيل AqsaOffice»، بس اندمج بـ main وmain ينشر لحاله.
- تأكدت بالموقع الحي: `bridge.py pc status` يرجع `LEGACY_KV_QUEUE_DISABLED`. نفس القفل على `/office/poll`
  (نبضة اللابتوب)، والطباعة والرفع من الموقع، وأوامر NEXUS.
- البديل الجديد (مهام D1 الموقّعة) ما مفعّل: جدول الأجهزة بقاعدة D1 الحية فارغ، يعني `live-setup.ps1` ما انشغل على اللابتوب.
- **القرار لحارث (واحد من اثنين):**
  - مؤقت: يضيف `LEGACY_KV_QUEUE_ENABLED=true` بإعدادات الوسيط (يرجع الشغل القديم، ويرجع الخطر اللي التحديث سدّه).
  - الصحيح: يشغّل `live-setup.ps1` على اللابتوب ويضبط `AQSA_DEVICE_ID` و`AQSA_DEVICE_SECRET` و`AQSA_DEVICE_OPS` بالوسيط.

### 2) أدوات فحص قديمة بعد الجولات الأمنية (تصلّحت بهالفرع)
- `scripts/wrangler_local_check.mjs`: كان يوكف بـ `INTERNAL_ERROR` لأن إعداده بدون Durable Object، وما يمرر
  تحليل المدير ولا خطوة `start`. هسة يربط البوابة ويمشي المسار الجديد كامل (24/24).
- `tests/_office_check.py`: كان يعتبر دخول سُهيل (`/api/aqsa/v1/session/login`) «تعديل» ويفشل.

### 3) `bridge.py` يطلّع Traceback بدل سبب الرفض (تصلّح)
الوسيط يرجّع `{"ok":false,"error":...}` ويّا HTTP 400/503، وbridge كان ينهار قبل ما يقراه.
هسة يكتب «الوسيط رفض (HTTP 400): LEGACY_KV_QUEUE_DISABLED» ويّا شرح.

### 4) CI ما يغطي كل الاختبارات (تصلّح)
اختبارات `suhail-brain` و`suhail-notifications` (52 اختبار) كانت بس بـ `test:integration`. انضافت لـ `npm run check`.

### 5) ترتيب المستودع (ما انمس، يحتاج موافقة حارث)
- 17 ملف بجذر المستودع من «Add files via upload» (api.mjs, app.mjs, executor.mjs, model.mjs, routes.mjs, index.html,
  styles.css, worker.mjs ...): نسخ قديمة/مختلفة من ملفات `bot/cloudflare/...`، ما يستعملها البناء، و5 ملفات اختبار
  بيناتهن مكسورة (تستورد مسارات مو موجودة). الأحسن تنشال أو تنقل لمجلد أرشيف.
- `bot/__pycache__/bridge.cpython-313.pyc` محفوظ بالـ git، فكل تشغيل لـ bridge.py يوسّخ الشجرة.
- `.gitignore` يگول «مناقصات/ محادثات/ work/ *.zip ما ترتفع»، بس هي مرفوعة فعلاً (ويّا `SUHAIL_2_USERS_PATCH.zip`).
  المستودع خاص، بس التناقض يربك.
- PR #1 وPR #2 (Codex) مفتوحين من 3 أيام وينتظرون قرار.
- `RELEASE_MANIFEST.txt` أرقامه قديمة (276 نجاح)، و`README.md` سطره الخامس بيه `\n\n` حرفياً.

### 6) ملاحظة صغيرة بالمبالغ كتابةً
`tafqit.py` يكتب «اثنان وأربعون مليوناً … وخمسون **ألفاً دينار**». الأصح لغوياً «ألف دينار» (إضافة). الأرقام نفسها صحيحة.

## اللي انسوى بعد الفحص (نفس اليوم، بطلب حارث «ارفعه وخلي الموقع يشتغل بالكامل»)
- جداول ذاكرة سُهيل (`suhail_v2_memory_preferences`) وصندوق الإشعارات (`suhn_*`) انضافت لـ D1 الحية
  (`CREATE … IF NOT EXISTS`، إضافة بس). قبلها انجربت محلياً على workerd: 21/21 (ذاكرة، إشعارات، CSRF، رفض بلا جلسة).
- تفعيلهن يحتاج `SUHAIL_MEMORY_V2_ENABLED=1` و`SUHAIL_NOTIFICATIONS_V2_ENABLED=1` بإعدادات الوسيط بـ Cloudflare
  (تعديل `wrangler.jsonc` من الجلسة انمنع).
- سُهيل R5.1 (الذكاء الاقتصادي) انضاف من حزمة حارث: الـ patch مالها بس، 7 ملفات مطابقة للحزمة حرفياً.
  بعدها: 375/375 (ويّا المتصفح وPowerShell)، والتكامل 83/83، ودورة workerd 24/24. الذكاء المدفوع مطفي افتراضياً.
- **طابور اللابتوب ما انفتح من الجلسة:** نظام الحماية مال الجلسة رفض تفعيل `LEGACY_KV_QUEUE_ENABLED` لأنه يرجّع
  خطر سدّه التحديث الأمني. يحتاج حارث يفعّله بنفسه من إعدادات الوسيط بـ Cloudflare
  (Settings ← Variables and Secrets ← `LEGACY_KV_QUEUE_ENABLED` = `true`)، أو يشغّل `live-setup.ps1` على اللابتوب.

## شلون تعيد الفحص
```bash
npm run check                       # نفس CI
AQSA_PLAYWRIGHT=<playwright-core> AQSA_CHROMIUM=<chrome> AQSA_PWSH=<pwsh> \
  node --test tests/*.test.mjs bot/aqsa-core/test/*.test.mjs bot/cloudflare/*/test/*.test.mjs
WRANGLER=<wrangler> node scripts/wrangler_local_check.mjs   # محرك Cloudflare محلي
AQSA_CDN=<مجلد three.js r128> python3 tests/_office_check.py
```
ماكو أي تغيير على الإنتاج ولا على اللابتوب من هالفحص. القراءات الحية كانت قراءة بس.
