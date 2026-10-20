# Engineering assessment — AQSA LIVE, 20 October 2026

> مصدر الجرد: قراءة الفرع `codex/aqsa-live-status-20261020` عند الرأس `1050cbac95dad00f60fa9d2039ab72d3d966d80f`، ومراجعة الملفات الحالية في PR #2 قبل إضافة الحزمة المعزولة. لا يُقدّم هذا التقرير حالة تشغيل live.

## النقاط التسع المطلوبة

1. **ما يُعاد استعماله:** حسب التسليم، Worker المناقصات، ملفات `office.html`/`hq.html`/`nexus.html` حيث تنطبق، سكربتات `bot/laptop/agent.ps1` الحالية، `bot/laptop/factory/factory.py`، `costing.py`، مكتبات BOQ والأرشفة وprice catalogue. لا إعادة اختراعها. لا تعديل `bot/single/*` يدوياً.
2. **موقع شاشة المناقصات:** ملفات `bot/cloudflare/*` مُبلغ عنها كأماكن Worker والشاشات؛ مصدر الشاشة المستقلة `young-mode-6822` **مفقود من الفرع حسب التسليم**. موقعها الأصلي غير مثبت من كود متاح؛ يجب إيجاد repo/branch/export قبل UI integration.
3. **كيف المساعد يفهم ويتكلم:** المُثبت بالتسليم محاكاة Web Speech browser opt-in مع TTS محلي إن توفر صوت عربي، لا STT/LLM/TTS حي موثق. **لم يتم التعرف على مزود voice الفعلي ولا أسعارَه.** وحدة deterministic intents المضافة ليست speech recognition ولا مساعداً حوارياً كاملاً.
4. **الوظائف إلى Windows:** الطابور KV القديم و`agent.ps1` غير مغيرين حسب التسليم؛ D1 noop وPython agent عقد تطوير معزول غير منشور. لا دليل أن جهاز Windows استلم عملاً حياً.
5. **عمليات الأعمال الموجودة:** Factory موجود وفق التسليم، BOQ Decimal + CSV، مسودات SQLite وأرشيف BOQ خاص وسجل أسعار مرجعي؛ لا اعتماد/ترقيم/طباعة حقيقي، ولا تسعير عطاء شامل إذا مُدخلاته ناقصة.
6. **المانع الحرج:** مصدر الصوت والشاشة، هوية موثقة + session، جهاز مصادق، approval موقّع بسياق الجلسة ومقيد ببصمة الحمولة، D1 access، Windows harmless integration، رقم رسمي once-only، وحقوق الملفات. لا اعتبار voice proof-of-identity.
7. **التخزين والتسليم المقترح:** البقاء على Cloudflare Worker؛ D1 للـapproval metadata وnoop outbox/audit عن طريق namespace معزول. حساب D1 الحقيقي يحتاج تفويض ودراسة migrations الحالية؛ لا نقل KV القديم حالياً. تنفيذ مؤثر على Windows مستقبلاً يحتاج agent durable inbox/dedup ومستندات hash وack/result.
8. **ضبط الميزانية $20–40:** لا تفعيل أي خدمة. module يطلب *أسعاراً فعلية* ويجري 500/2000/5000 سيناريو، وقرار application-level cost guard مع buffer؛ ليس عداداً أو cutoff متزامناً بفاتورة المزود. actual limits تحتاج ledger ذري ومراقبة فواتير المزود.
9. **الدفعة الأولى الدقيقة:** module مستقل `aqsa_live_security` فيه typed approvals + safe noop outbox + Iraqi intent suggestions + cost-policy simulation + tests، لا يغير existing Worker أو agent أو factory. هذا الملف شاهد على تنفيذ أول increment محلي وليس تكامل company-ready.

## قرار معماري

لا يُنشر صندوق noop الجديد بجانب نظام jobs الموجود؛ هو fixture يثبت شرط الموافقة وCAS محلياً. الدمج النهائي يُختار فقط بعد فحص schema المستودع الحالي.

**ADR-2026-10-20-dev-gate:** اختيار موافقات مقيّدة ببصمة طلب على الخادم مع عدم تفويض أي فعل حقيقي من رسالة صوتية. اختيار noop فقط الآن، ومطابقة أسماء الجداول إلى النظام الحالي قبل أية D1 migration. السبب: أولوية منع المكرر/المزور والتعامل مع retries قبل print أو document finalization.

مخاطر لم يُحسم أمرها: D1 remote semantics، سلوك نشر triggers، عزل صلاحيات مستخدمين في شاشات كبيرة، أصالة مصادر المناقصات والأسعار، صيانة Windows القديمة، حالة طابور KV الحالي، كلفة STT/TTS، خصوصية المكتب.

## ترتيب إنجاز ما بعد الاستيراد

**P0:** عثور على الشاشة والصوت وواقع الـauth والـD1 دون تعديل production.
**P1:** تجربة واجهة حقيقية على ضعيف laptop (RTL/CPU/mic/mute/offline) مع dummy data فقط.
**P2:** ربط view-only tender/status بbackend مصادق بلا LLM ضروري.
**P3:** noop من Worker -> agent تجريبي Windows مع ACK/lease/result حقيقي؛ موافقة مالك لأي تركيب جهاز.
**P4:** draft/final/official-number once-only مع اختبار «لا print بلا approval».
**P5:** BOQ Windows archive + price review provenance + keeper access.
**P6:** مصادر الموردين الحقيقية، budget pilot، AI conversation provider بعد مراجعة الكلفة.

لم يتغير أي deployment، secret، DNS، device أو official record في هذه الجلسة.

## ملحق 20 تشرين الأول 2026 — توسيع آمن محلي

أضيف read-only tender orchestrator، projector/checklist، وusage reservation ledger
بشكل منفصل عن Worker. نفذنا **96 اختباراً ناجحاً** و`npm run demo` مع بيانات
اصطناعية، من غير اتصال AWS/Cloudflare/Windows/AI أو وثائق رسمية.
لا يمكن اعتماد أي استنتاج بأنه تم الربط مع الصوت/موقع المناقصات،
أو سريان migrations عن بُعد. ما يحتاج owner: مصدر الشاشة والصوت،
جلسة موثّقة، صلاحيات خدمة/جهاز، D1 المصرح، لابتوب اختبار، الأسعار الفعلية.


## مراجعة الحزمة المنقولة — 20 تشرين الأول 2026

تم فحص سلامة مسارات ZIP وبصمات SHA-256؛ لا يوجد ملف في المسار الأعلى أو يحوي `..`. اختُبرت الحزمة 96/96 على Node 24.19.0 وشُغّل demo صناعي بنجاح. أضيفت كحزمة منفصلة `aqsa_live_security/` كي تبقى قابلة للمراجعة والاختبار ولا تدخل Worker bundle.

وجدنا في الفرع الحالي `bot/cloudflare/live-jobs.js`, `bot/cloudflare/jobs/store.js`, `bot/cloudflare/migrations/0001_live_jobs.sql` و`live-core.js` مع اختبارات الوظائف والسياق. لذلك `aqsa_sec_noop_outbox` وتدفق `live-readonly` في التسليم لا يغيران النظام الموجود ولا يعدّان وصلة إنتاج؛ لا تستخدمهما كطابور موازٍ. الإضافة تُثبت بدائل/اختبارات للتصميم، وتبقى خطوة التطوير التالية توحيد بوابة الموافقة وسجل الميزانية مع worker/jobs الحاليين بعد توثيق middleware الشخصي الحقيقي وفحص D1 محلياً.

بعد إضافة `npm run test:aqsa-security` إلى `npm run check` نجح الفحص النهائي: 190 اختبار Node (96 للحزمة +94 للمستودع) و127 Python، مع source safety scan. نجح أيضاً HTTP noop e2e و`py_compile`. لم يُطبق migration على Wrangler أو D1، ولم يجر اتصال بجهاز Windows أو مصدر الصوت.
