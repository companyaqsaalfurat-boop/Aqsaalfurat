# نسخة مستودع GitHub — واجهة مناقصات سُهيل (اختبار خاص فقط)

## شنو انضاف؟
- `bot/cloudflare/aqsa-live/tenders.html` — صفحة سُهيل الجديدة (بدون CDN خارجي).
- `bot/cloudflare/aqsa-live/tenders.css` — تنسيقات محلية مستقلة.
- `bot/cloudflare/aqsa-live/src/tenders-dashboard.mjs` — البحث والتصفية والعرض.
- `bot/cloudflare/aqsa-live/src/tenders-adapter.mjs` — الاتصال بنفس API الموثّق الموجود أصلاً، ويحمّل كل صفحات المناقصات المعروضة عبر API.
- `tests/suhail-tenders-upload.test.mjs` — فحوصات بسيطة للعقد، منع عرض بيانات وهمية، ووجود المسارات.
- أعيد بناء ملفات Worker وAssets المولّدة ليتعرف على الصفحة الجديدة دون استبدال بقية الصفحات.

المسار **بعد البناء وضمن Worker تجريبي مهيّأ**: `/aqsa-live/tenders.html`.
يلزم تسجيل دخول صحيح من `/aqsa-live/login.html` ووجود إعداد مصدر البيانات؛ وإلا لن تظهر المناقصات.
الصفحة الجديدة للعرض والبحث فقط، وزر تفاعلها المرئي ليس مايكروفون أو مساعداً يتكلم.
البيانات التي لا يعيدها API مثل الكلفة، الدراسة، رقم المناقصة، الجهة والأخبار تبقى «غير متوفرة» ولا تُخترع.

## الرفع على GitHub
**فقط إلى مستودع Private وفرع تجريبي، بدون Deploy.**
1. خذ نسخة احتياطية من المستودع الحالي وإعدادات Cloudflare قبل كل شيء.
2. افتح المستودع في GitHub Desktop وأنشئ فرعاً جديداً اسمه `feature/suhail-tenders-dashboard`.
3. استخرج محتويات ملف ZIP الجاهز، وانسخ الملفات والمجلدات داخله إلى **جذر المستودع المحلي** (لا تنسخ المجلد الحاوي كطبقة إضافية، ولا تحذف `.git`).
4. راجع جميع الـChanges قبل Commit. لا تمسح ملفات قديمة غير موجودة بالحزمة، وافحص أي تعارض مع تغييرات حديثة.
5. من داخل المشروع اختبر: `npm run check`، و`npm run build`، و`npm run check` مرة أخرى (Node 22.16+ وPython 3 مطلوبان).
6. Commit بعنوان `feat: add authenticated Suhail tender dashboard preview` ثم Push للفرع الجديد.
7. افتح Pull Request للمراجعة **بدون Merge إلى main**. افحص Cloudflare Workers Builds لأن بعض إعدادات الحساب قد تنشر تلقائياً حتى الفروع التجريبية.

## ممنوع خلال الرفع
- مستودع عام (Public). الشفرة تحوي معلومات أعمال ومراجع وموارد Cloudflare قد تكون فعلية.
- أي `.env` أو `.dev.vars` أو PIN أو Token أو مفاتيح أو قاعدة بيانات أو ملفات عمل شخصية.
- نشر الإنتاج أو `wrangler deploy` باستخدام `wrangler.jsonc` الحالي.
- افتراض تطابق إعداد Worker في الملفات مع Worker العامل، أو اختبار بيانات حقيقية قبل موافقة الإدارة.

## للتجربة المحلية المعزولة
`npm run live:dev` يشغّل خادم عرض تجريبي ببيانات مصطنعة، ويفترض أن توليد الـAssets تم عبر `npm run build`. يمكن فتح `/aqsa-live/tenders.html` بعد تسجيل دخول التجربة من `/aqsa-live/login.html`. 
راجع `README_SECURITY_FIX_ROUND3_AR.md` لتحذيرات الأمان (NO-GO للإنتاج)، و`docs/DEPLOYMENT_AR.md` لخطة المعاينة والتحقق.
