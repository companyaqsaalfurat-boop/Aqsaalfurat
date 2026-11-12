# جرد وظائف التطبيق (أساس V3)

> 2026-11-12 · جرد للقراءة فقط، ماكو تغيير كود. الفرع ccr-cfc129bb-v1g86m. نسخة JSON: `docs/design/app-v3/inventory.json` (166 سطر).
> الأعلام مأخوذة من `wrangler.jsonc` (vars) اليوم، و`SUHAIL_RBAC_V2=1` يعني جدول `V2_POLICY` بـ `aqsa-integration/policy.mjs` هو المعتمد: المدير (director) ياخذ كل صلاحيات `op.*` وحارث يزيد عليها `admin.*`.

## الخلاصة
1. المجموع 166 وظيفة: home 10، tenders 40، upload 6، archive 10، owner-tools 76، account 11، removed 13.
2. حسب الدور: حارث يوصل 165، المدير يوصل 109 (مشتركة 108، لحارث بس 57، للمدير بس 1). دور المدير بالخادم هو director (وبالقديم manager = رمز MANAGER_PIN).
3. الصوت ووجه سُهيل: 11 وظيفة تنشال، منها 8 بالصوت بس (مايك، كلمة سهيل، محادثة مباشرة، نطق، ترحيب، وجه).
4. مطفية بالإنتاج (علم مطفي): 10 وظيفة، كلها التسعير (SUHAIL_PRICE_ENGINE_ENABLED مو موجود) + مقارنة الخدمات (SUHAIL_AI_COMPARE_ENABLED=0).
5. موجودة بالصفحات القديمة (hq/office/nexus) وما إلها مقابل كامل بسُهيل: 41 وظيفة؛ الأهم قرار المدير «ندخل / لا ندخل» (/office/decide) وقائمة القرارات المعلّقة، وطلبات البوت، وأوامر اللابتوب (قفل/نوّم/طفّي/صوت/رسالة).

## مفاتيح القراءة
- «منو يوصلها» = منو ينجح فعلاً بالإنتاج اليوم (مو بس منو يشوف الزر). مثلاً شاشات الرفع والدراسة والتعديل: الواجهة تظهرها للمدير بس `/office/*` بالخادم لحارث بس (انظر الملاحظات).
- «وين اليوم» = الملف:السطر (مسارات `suhail-app/` إلا إذا انذكر غير هيج). `[قديم]` = صفحة من `bot/cloudflare/hq.html` أو `office.html` أو `nexus.html` وماكو مقابلها بسُهيل.
- «البوابة/العلم» = الصلاحية (`policy.mjs`) ثم العلم. (مطفي) = العلم مطفي بالإنتاج.
- علامات: «ذكاء مدفوع» يصرف من سقف الذكاء، «حساس» يطبع أو يرسل أو يسوي مهمة لابتوب أو يغيّر جهاز.

## الرئيسية (شنو لازم أسوي هسة) (home) — 10

| id | الوظيفة | منو يوصلها | وين اليوم (file:line) | API | البوابة/العلم | علامات |
|---|---|---|---|---|---|---|
| register-expiries-list | قائمة الكفالات وتواريخ انتهائها → قريباً ينتهي | حارث + المدير | register.html — جدول expiries register.html:7 / register.mjs:27 | GET /api/aqsa/v1/owner/tender-register | op.register / TENDER_REGISTER_ENABLED | — |
| ask-job-status | حالة آخر طلب → طلباتي | حارث + المدير | index.html — index.html typeBox (:104) / app.mjs:567 -> handle :259 ؛ متابعة تلقائية watchJob app.mjs:334 | POST /api/aqsa/v1/assistant/turn؛ GET /api/aqsa/v1/jobs/:id | — | — |
| ask-return-home | رجعني لسُهيل → الرئيسية | حارث + المدير | index.html — زر homeBtn index.html:109 / محلي app.mjs:252 | — | — | — |
| notifications-unread-count | عدّاد الإشعارات الجديدة → الرئيسية | حارث + المدير | index.html — checkNotifications app.mjs:357 (كل دقيقة) | GET /api/aqsa/v1/suhail/notifications/unread-count | SUHAIL_NOTIFICATIONS_V2_ENABLED | — |
| notifications-read | قراءة الإشعارات → الرئيسية | حارث + المدير | index.html — بطاقة data-command index.html:149 / readNotifications app.mjs:345 | GET /api/aqsa/v1/suhail/notifications?limit=5 | SUHAIL_NOTIFICATIONS_V2_ENABLED | — |
| legacy-decisions-list | قرارات وتقييمات تنتظر المدير → قرارات تنتظر | حارث + المدير | hq.html [قديم] — page-decisions hq.html:365 / renderDecisions :610 | GET /office/decide | رمز المكتب أو المدير / LEGACY | — |
| legacy-pending-approvals | موافقات اللابتوب المعلّقة بالتلغرام → طلبات تنتظر | حارث | hq.html [قديم] — S.approvals hq.html:595,605 | GET /office/api | رمز المالك / LEGACY | — |
| legacy-inbox-feed | صندوق النشاط: مناقصات جديدة، نتائج اللابتوب، موافقات → الرئيسية | حارث + المدير | hq.html [قديم] — page-inbox hq.html:366, renderInbox :603, فلاتر INBOX_F | GET /office/api | رمز المكتب / LEGACY | — |
| legacy-mark-read | اعتبرها مقروءة → الرئيسية | حارث + المدير | hq.html [قديم] — mark-read hq.html:604 | POST /office/read | رمز المكتب / LEGACY | — |
| legacy-overview-attention | ملخص «شنو يحتاج انتباه اليوم» → الرئيسية | حارث + المدير | hq.html [قديم] + nexus.html [قديم] — renderAttention hq.html:616 / page-overview hq.html:327; nexus.html:185 | GET /office/api؛ GET /office/data?what=itp؛ GET /office/decide | رمز المكتب / LEGACY | — |

## المناقصات (tenders) — 40

| id | الوظيفة | منو يوصلها | وين اليوم (file:line) | API | البوابة/العلم | علامات |
|---|---|---|---|---|---|---|
| tenders-list | شاشة المناقصات المفتوحة → قائمة المناقصات | حارث + المدير | tenders.html — الشاشة كلها + load() src/tender-screen.mjs:40,75 | GET /api/aqsa/v1/tenders?page=&page_size= | AQSA_LIVE_ENABLED | — |
| tenders-counters | عدّادات مفتوحة/كركوك/أسبوع/3 أيام → قائمة المناقصات | حارث + المدير | tenders.html — بطاقات c-all..c-urgent tenders.html:175-180 | GET /api/aqsa/v1/tenders | — | — |
| tenders-gov-filter | فلتر المحافظة → قائمة المناقصات | حارث + المدير | tenders.html — أزرار govs src/tender-screen.mjs:148 | — | — | — |
| tenders-search | بحث بالعنوان أو الجهة → قائمة المناقصات | حارث + المدير | tenders.html — مربع q tenders.html:187 / src/tender-screen.mjs:152 | — | — | — |
| tenders-refresh | تحديث القائمة → قائمة المناقصات | حارث + المدير | tenders.html — زر ref src/tender-screen.mjs:153 (وعند عودة التبويب :224) | GET /api/aqsa/v1/tenders | — | — |
| tenders-detail-popup | تفاصيل مناقصة (نافذة) → صفحة المناقصة | حارث + المدير | tenders.html — open() src/tender-screen.mjs:162, tenders.html:197 | — | — | — |
| tenders-open-platform | فتح صفحة المنصة → صفحة المناقصة | حارث + المدير | tenders.html — رابط p-link src/tender-screen.mjs:175 | — | — | — |
| tenders-open-pdf | فتح إعلان PDF → صفحة المناقصة | حارث + المدير | tenders.html — رابط p-pdf src/tender-screen.mjs:176 | — | — | — |
| tender-night-study | ادرسها الليلة → صفحة المناقصة | حارث + المدير | tenders.html — زر p-night tenders.html:202 / src/tender-screen.mjs:181 | GET /api/aqsa/v1/suhail/batch/queue؛ POST /api/aqsa/v1/suhail/batch/queue | op.tenders.batch / SUHAIL_BATCH_ENABLED | ذكاء مدفوع |
| tenders-wall-display | عرض شاشة المكتب (تمرير/ملء الشاشة) → قائمة المناقصات | حارث + المدير | tenders.html — أزرار auto/full src/tender-screen.mjs:155-156 + الشريط الإخباري | — | — | — |
| board-results | نتائج طلب سُهيل بالمرصد → قائمة المناقصات | حارث + المدير | index.html — قسم board index.html:162 / openBoard app.mjs | GET /api/aqsa/v1/tenders؛ POST /api/aqsa/v1/assistant/turn | AQSA_LIVE_ENABLED | — |
| board-gov-chips | أزرار المحافظات بالمرصد → قائمة المناقصات | حارث + المدير | index.html — bGovs index.html:179 / app.mjs paintBoard | — | — | — |
| board-search | بحث المرصد → قائمة المناقصات | حارث + المدير | index.html — bSearch index.html:186 / app.mjs:~583 | — | — | — |
| board-sort | ترتيب (الأقرب إغلاقاً/عنوان/محافظة) → قائمة المناقصات | حارث + المدير | index.html — bSort index.html:187 / app.mjs:557 | — | — | — |
| board-rating-filter | فلتر تقييم الفرصة 🟢🟡🔴 → قائمة المناقصات | حارث + المدير | index.html — bColor index.html:188 / app.mjs:558 | GET /api/aqsa/v1/tenders | — | — |
| board-detail-panel | لوحة تفاصيل المرصد + روابط الوثيقة → صفحة المناقصة | حارث + المدير | index.html — bDetail index.html:198 / app.mjs showDetail | — | — | — |
| board-autoscroll-fullscreen | تمرير تلقائي وملء الشاشة بالمرصد → قائمة المناقصات | حارث + المدير | index.html — bAuto/bFullscreen index.html:166,193 / app.mjs:559,571 | — | — | — |
| tender-workspace | صفحة مشروع المناقصة (قراءة) → صفحة المناقصة | حارث + المدير | tender.html — tender.mjs:68 (تنفتح من روابط register.html بس) | GET /api/aqsa/v1/tenders/:id/workspace | op.tenders.read (+op.register للسجل الزمني) / SUHAIL_TENDER_WORKSPACE | — |
| evidence-index | فهرسة أدلة الوثيقة بعد الدراسة → صفحة المناقصة | حارث + المدير | study.html — indexEvidence tender-study.mjs:140 (تلقائي) | POST /api/aqsa/v1/evidence/ingest | op.tenders.read / SUHAIL_EVIDENCE_ENABLED | — |
| evidence-ask | اسأل الوثيقة (بالقواعد، مجاني) → صفحة المناقصة | حارث + المدير | study.html — evidenceAsk study.html:44 / tender-study.mjs:170 | GET /api/aqsa/v1/evidence/ask | op.tenders.read / SUHAIL_EVIDENCE_ENABLED | — |
| evidence-approve | اعتمد معلومة بعد مراجعة الأصل → صفحة المناقصة | حارث + المدير | study.html — زر ok tender-study.mjs:161 | POST /api/aqsa/v1/evidence/approve | op.knowledge.approve / SUHAIL_EVIDENCE_ENABLED | — |
| ask-search-tenders | اطلب مناقصات (محافظة أو كلمة) → قائمة المناقصات | حارث + المدير | index.html — index.html typeBox (:104) / app.mjs:567 -> handle :259 ؛ بطاقات data-command :130,131 | POST /api/aqsa/v1/assistant/turn | SUHAIL_ASSISTANT_V2_BRIDGE_ENABLED | — |
| ask-open-tender-number | افتح مناقصة برقمها → قائمة المناقصات | حارث + المدير | index.html — محلي office-intents.mjs / local-controls.mjs parseScreenCommand | — | — | — |
| ask-analyze | حللها → صفحة المناقصة | حارث + المدير | index.html — index.html typeBox (:104) / app.mjs:567 -> handle :259 | POST /api/aqsa/v1/assistant/turn | SUHAIL_ASSISTANT_V2_BRIDGE_ENABLED | — |
| ask-cost | احسب كلفتها → صفحة المناقصة | حارث + المدير | index.html — index.html typeBox (:104) / app.mjs:567 -> handle :259 | POST /api/aqsa/v1/assistant/turn | — | — |
| ask-suppliers | الموردين → صفحة المناقصة | حارث + المدير | index.html — index.html typeBox (:104) / app.mjs:567 -> handle :259 | POST /api/aqsa/v1/assistant/turn | — | — |
| ask-enter-tender | ندخل بيها؟ (يوجّه للقرار فقط) → صفحة المناقصة | حارث + المدير | index.html — index.html typeBox (:104) / app.mjs:567 -> handle :259 | POST /api/aqsa/v1/assistant/turn | MATRIX enter_tender | — |
| ask-free-text | سؤال حر لسُهيل → اسأل | حارث + المدير | index.html — index.html typeBox (:104) / app.mjs:567 -> handle :259 | POST /api/aqsa/v1/assistant/turn -> POST /api/aqsa/v1/suhail/turn?format=live | SUHAIL_BRAIN_V2_ENABLED + SUHAIL_PAID_ROUTINE_ENABLED | ذكاء مدفوع |
| ask-deadline-selected | شكد باقي على الغلق → صفحة المناقصة | حارث + المدير | index.html — محلي office-intents.mjs:32 -> app.mjs:280 | — | — | — |
| ask-scroll-pause-resume | وقف / كمل تمرير القائمة → قائمة المناقصات | حارث + المدير | index.html — محلي local-controls.mjs parseScreenCommand -> app.mjs:273 | — | — | — |
| ask-fullscreen | ملء الشاشة بالأمر → قائمة المناقصات | حارث + المدير | index.html — محلي office-intents.mjs:38 -> app.mjs:285 | — | — | — |
| legacy-manager-decision | قرار المدير: ندخل / لا ندخل → صفحة المناقصة | المدير | hq.html [قديم] — decide() hq.html:508-535, أزرار :495 | POST /office/decide (X-Office-Pin=MANAGER_PIN) | رمز المدير بس / LEGACY (/office/decide) | — |
| legacy-evaluate-tender | قيّم مناقصة (مهمة تحليل لـ Claude) → صفحة المناقصة | حارث | hq.html [قديم] — evaluate() hq.html:506 | POST /office/ai (create, to claude, tender_analysis) | رمز المالك / LEGACY | — |
| legacy-itp-fresh-pull | اسحب المناقصات من المنصة هسة → قائمة المناقصات | حارث + المدير | hq.html [قديم] + nexus.html [قديم] — itp-fresh hq.html:347 / nexus.html:219 | GET /office/data?what=itp&fresh=1 | رمز المكتب / LEGACY | — |
| legacy-new-and-soon-chips | فلتر «جديد» و«يغلق خلال أسبوع» → قائمة المناقصات | حارث + المدير | hq.html [قديم] + nexus.html [قديم] — t-quick hq.html:350 / nexus.html:225 | — | رمز المكتب / LEGACY | — |
| legacy-sort-by-cost | ترتيب بالأعلى كلفة / الأحدث نشراً → قائمة المناقصات | حارث + المدير | hq.html [قديم] — t-sort hq.html:349 | — | رمز المكتب / LEGACY | — |
| legacy-export-csv | تصدير المناقصات CSV → قائمة المناقصات | حارث + المدير | hq.html [قديم] — export-itp hq.html:347 | — | رمز المكتب / LEGACY | — |
| legacy-hide-not-ours | «ما تهمنا» (إخفاء مناقصة) → قائمة المناقصات | حارث + المدير | hq.html [قديم] — toggleHidden hq.html:501,504 (localStorage) | — | رمز المكتب / LEGACY | — |
| legacy-star-saved | نجمة حفظ مناقصة → قائمة المناقصات | حارث + المدير | hq.html [قديم] — toggleSaved hq.html:503 (localStorage) | — | رمز المكتب / LEGACY | — |
| legacy-selected-pipeline | الفرص المنتقاة (قائمة الشركة) + تصدير → قائمة المناقصات | حارث | hq.html [قديم] — page-selected hq.html:355 | GET /office/data?what=tenders | رمز المكتب / LEGACY | — |

## الرفع والدراسة (upload) — 6

| id | الوظيفة | منو يوصلها | وين اليوم (file:line) | API | البوابة/العلم | علامات |
|---|---|---|---|---|---|---|
| study-rules | ادرس PDF بالقواعد → ارفع وادرس | حارث | study.html — زر studyGo study.html:32 / tender-study.mjs:77 | POST /office/pc (target factory, tender_study)؛ GET /office/pc?id= | op.tenders.study (ويحتاج رمز المكتب) | حساس |
| study-condense | كثّف الوثيقة محلياً (مجاني) → ارفع وادرس | حارث | study.html — زر condenseGo study.html:32 / tender-study.mjs:183 | POST /office/pc (target factory, tender_condense)؛ GET /office/pc?id= | op.tenders.study (ويحتاج رمز المكتب) | حساس |
| study-paid-condensed | حلّل الملخص بـ Claude → ارفع وادرس | حارث | study.html — زر sendCondensedGo study.html:40 / tender-study.mjs:109 | POST /api/aqsa/v1/suhail/documents/study (dry_run ثم consent) | op.tenders.study / SUHAIL_DOCUMENT_LANE_ENABLED | ذكاء مدفوع |
| study-copy-text | انسخ نص الدراسة → ارفع وادرس | حارث | study.html — زر copyStudy tender-study.mjs:189 | — | — | — |
| files-upload-inbox | ارفع ملفات المناقصة للمراجعة (لحد 150MB) → ارفع وادرس | حارث | files.html — inboxSend files.html:101 / src/files.mjs:147 | POST /office/part؛ POST /office/commit (cmd inboxfile) | op.files (الخادم القديم: جلسة المالك أو رمز المكتب) | حساس |
| files-job-status | فحص حالة مهام الرفع والطباعة → ارفع وادرس | حارث | files.html — refreshJobs files.html:117 / src/files.mjs:150 | GET /office/pc?id=job-... | — | — |

## الأرشيف والملفات (archive) — 10

| id | الوظيفة | منو يوصلها | وين اليوم (file:line) | API | البوابة/العلم | علامات |
|---|---|---|---|---|---|---|
| ask-search-documents | دوّر بالمستندات → بحث الأرشيف | حارث + المدير | index.html — index.html typeBox (:104) / app.mjs:567 -> handle :259 | POST /api/aqsa/v1/assistant/turn | — | — |
| archive-browse | تصفح مجلدات الأرشيف → الأرشيف | حارث + المدير | archive.html — open() src/archive.mjs:33, مسار trail :26 | GET /api/aqsa/v1/archive/list | op.archive / SUHAIL_ARCHIVE_ENABLED | — |
| archive-search | بحث باسم الملف بالأرشيف → الأرشيف | حارث + المدير | archive.html — searchForm archive.html:62 / src/archive.mjs:46 | GET /api/aqsa/v1/archive/search | op.archive / SUHAIL_ARCHIVE_ENABLED | — |
| archive-preview | معاينة ملف (PDF/صورة/Word نص) → الأرشيف | حارث + المدير | archive.html — viewer archive.html:70 / src/archive.mjs:81-105 | GET /api/aqsa/v1/archive/file?id= | op.archive / SUHAIL_ARCHIVE_ENABLED | — |
| archive-download | نزّل الملف → الأرشيف | حارث + المدير | archive.html — رابط download archive.html:72 / src/archive.mjs:90 | GET /api/aqsa/v1/archive/file?id= | op.archive / SUHAIL_ARCHIVE_ENABLED | — |
| archive-share | شارك الملف (واتساب / تلغرام / مشاركة الجهاز) → الأرشيف | حارث + المدير | archive.html — shareWa/shareTg/shareFile archive.html:73-75 / src/archive.mjs:64-69 | GET /api/aqsa/v1/archive/file?id= | op.archive / SUHAIL_ARCHIVE_ENABLED | حساس |
| archive-open-tab | افتحه كامل بتبويب → الأرشيف | حارث + المدير | archive.html — newTab archive.html:76 / src/archive.mjs:95 | GET /api/aqsa/v1/archive/file?id= | op.archive / SUHAIL_ARCHIVE_ENABLED | — |
| archive-print | اطبع من الأرشيف (ضغطتين) → الأرشيف | حارث + المدير | archive.html — زر print archive.html:71 / src/archive.mjs:126 | POST /api/aqsa/v1/archive/print؛ GET /api/aqsa/v1/archive/print-status?job= | op.archive + op.print / SUHAIL_ARCHIVE_ENABLED | حساس |
| drive-search-import | بحث الدرايف وإضافة الملف للوارد أو للتعديل → الأرشيف | حارث + المدير | files.html — قسم driveTitle files.html:39 / drive-archive.mjs:60-100 | GET /api/aqsa/v1/archive/drive-search؛ GET /api/aqsa/v1/archive/drive-file | op.archive / SUHAIL_ARCHIVE_ENABLED | — |
| legacy-laptop-file-browser | تصفح ملفات اللابتوب (دوّر/نزّل/ارفع/انسخ/ضغط/PDF) → الأرشيف | حارث | hq.html [قديم] + nexus.html [قديم] — page-documents hq.html:360, fileAction :584; nexus.html:265 | POST /office/pc (roots/ls/find/get/put/mkdir/copy/zip/pdf) | رمز المالك / LEGACY | حساس |

## أدوات حارث (owner-tools) — 76

| id | الوظيفة | منو يوصلها | وين اليوم (file:line) | API | البوابة/العلم | علامات |
|---|---|---|---|---|---|---|
| all-devices | أجهزة وجلسات كل الحسابات → أجهزة وتدقيق | حارث | devices.html — نفس القائمة بنطاق everyone devices.mjs:98 | GET /api/aqsa/v1/session/devices?all=1 | admin.devices / AQSA_TRUSTED_DEVICES_ENABLED | — |
| all-devices-revoke | اطلع الكل إلا هذا الجهاز → أجهزة وتدقيق | حارث | devices.html — زر revokeAll (نطاق everyone) devices.mjs:143 | POST /api/aqsa/v1/session/devices/revoke-all | admin.devices / AQSA_TRUSTED_DEVICES_ENABLED + AQSA_STEP_UP_ENABLED | حساس |
| audit-log | سجل التدقيق (منو سوّى شنو) → أجهزة وتدقيق | حارث | devices.html — قائمة audit + «عرض الأقدم» devices.mjs:120 | GET /api/aqsa/v1/admin/audit | admin.audit / AQSA_TRUSTED_DEVICES_ENABLED | — |
| health-check | فحص المنظومة → فحص المنظومة | حارث | health.html — health.mjs:20 + زر refresh :42 | GET /api/aqsa/v1/owner/health | admin.health | — |
| health-recent-errors | آخر أخطاء المنظومة → فحص المنظومة | حارث | health.html — renderErrors health.mjs:12 | GET /api/aqsa/v1/owner/health | admin.health / SUHAIL_OBS_ENABLED | — |
| ai-cost-budget | سقف الذكاء والمصروف الشهري → كلفة الذكاء | حارث | costs.html — costs.mjs:20 | GET /api/aqsa/v1/suhail/ai/budget | admin.ai.budget / SUHAIL_BUDGET_RECONCILE | — |
| ai-cost-by-tender | كلفة الذكاء حسب المناقصة والجهة → كلفة الذكاء | حارث | costs.html — جداول tenders/entities costs.mjs:26 | GET /api/aqsa/v1/suhail/ai/tender-costs?month= | admin.ai.budget / SUHAIL_TENDER_BUDGET_CAPS | — |
| ai-cache-savings | التوفير من ذاكرة النتائج → كلفة الذكاء | حارث | costs.html — stat saved costs.mjs:35 | GET /api/aqsa/v1/suhail/ai/budget | admin.ai.budget / SUHAIL_AI_RESULT_CACHE | — |
| ai-provider-pick | اختيار خدمة الذكاء → الذكاء | حارث + المدير | ai-providers.html — قائمة provider + حفظ ai-providers.mjs:30 (localStorage) | GET /api/aqsa/v1/suhail/ai/providers | SUHAIL_BRAIN_V2_ENABLED | — |
| ai-provider-test | جرّب سؤال على الخدمة → الذكاء | حارث + المدير | ai-providers.html — زر send ai-providers.mjs:46 | POST /api/aqsa/v1/suhail/turn | SUHAIL_BRAIN_V2_ENABLED | ذكاء مدفوع |
| ai-provider-compare | قارن ثلاث خدمات → الذكاء | حارث | ai-providers.html — خيار «all» ai-providers.mjs:49 | POST /api/aqsa/v1/suhail/turn | admin.ai.compare / SUHAIL_AI_COMPARE_ENABLED (مطفي) | ذكاء مدفوع |
| board-handoff-export | نزّل ملف تسليم للاستوديو المحلي → المصنع والحزم | حارث + المدير | index.html — زر dHandoff index.html:203 / app.mjs:479 + review-handoff.mjs | GET /api/aqsa/v1/session | — | — |
| register-view | سجل المناقصات والملخص → السجل والكفالات | حارث + المدير | register.html — register.mjs:14-36 | GET /api/aqsa/v1/owner/tender-register | op.register / TENDER_REGISTER_ENABLED | — |
| register-outcome | سجّل نتيجة مناقصة → السجل والكفالات | حارث + المدير | register.html — نموذج outcome register.html:6 / register.mjs:44 | POST /api/aqsa/v1/owner/tender-register/outcome | op.register / TENDER_REGISTER_ENABLED | — |
| register-expiry | أضف / حدّث كفالة أو مستمسك → السجل والكفالات | حارث + المدير | register.html — نموذج expiry register.html:8 / register.mjs:44 | POST /api/aqsa/v1/owner/tender-register/expiry | op.register / TENDER_REGISTER_ENABLED | — |
| register-history-hint | مقارنة تاريخية حسب الجهة → السجل والكفالات | حارث + المدير | register.html — suggestions register.html:4 / register.mjs:30 | GET /api/aqsa/v1/owner/tender-register | op.register / TENDER_REGISTER_ENABLED | — |
| pricing-status | حالة خدمة التسعير → التسعير | حارث + المدير | pricing.html — start() pricing-page.mjs:44 | GET /api/aqsa/v1/pricing/status | op.pricing / SUHAIL_PRICE_ENGINE_ENABLED (مطفي) | — |
| pricing-new | سجّل مناقصة جديدة بجدول كميات → التسعير | حارث + المدير | pricing.html — نموذج pricingNew pricing.html:14 / pricing-page.mjs:25 | POST /api/aqsa/v1/pricing/drafts | op.pricing / SUHAIL_PRICE_ENGINE_ENABLED (مطفي) | — |
| pricing-import | استورد بنود من JSON → التسعير | حارث + المدير | pricing.html — نموذج pricingImport pricing.html:22 / pricing-page.mjs:37 | POST /api/aqsa/v1/pricing/drafts | op.pricing / SUHAIL_PRICE_ENGINE_ENABLED (مطفي) | — |
| pricing-open | افتح مناقصة مسعّرة → التسعير | حارث + المدير | pricing.html — قائمة pricingTender pricing.html:24 / pricing-page.mjs:15 | GET /api/aqsa/v1/pricing/drafts؛ GET /api/aqsa/v1/pricing/tenders/:id | op.pricing / SUHAIL_PRICE_ENGINE_ENABLED (مطفي) | — |
| pricing-settings | كلف وهامش وأسعار صرف → التسعير | حارث + المدير | pricing.html (pricing-workbook) — احفظ الكلف pricing-workbook.mjs:135 | POST /api/aqsa/v1/pricing/tenders/:id/workbook | op.pricing / SUHAIL_PRICE_ENGINE_ENABLED (مطفي) | — |
| pricing-offer-add | أضف سعر مجهز لبند → التسعير | حارث + المدير | pricing.html (pricing-workbook) — احفظ السعر pricing-workbook.mjs:170 | POST /api/aqsa/v1/pricing/tenders/:id/workbook | op.pricing / SUHAIL_PRICE_ENGINE_ENABLED (مطفي) | — |
| pricing-offer-decide | اعتمد أو ارفض سعر → التسعير | حارث + المدير | pricing.html (pricing-workbook) — أزرار القرار pricing-workbook.mjs:157 | POST /api/aqsa/v1/pricing/tenders/:id/select؛ POST /api/aqsa/v1/pricing/tenders/:id/review | op.pricing / SUHAIL_PRICE_ENGINE_ENABLED (مطفي) | — |
| pricing-find-prices | ابحث عن سعر بالإنترنت → التسعير | حارث + المدير | pricing.html (pricing-workbook) — زر pricing-workbook.mjs:182 | POST /api/aqsa/v1/pricing/tenders/:id/find؛ POST /api/aqsa/v1/pricing/tenders/:id/search | op.pricing / SUHAIL_PRICING_SOURCES_ENABLED (مطفي) | ذكاء مدفوع |
| pricing-export | نزّل جدول الكلفة → التسعير | حارث + المدير | pricing.html (pricing-workbook) — نزّل جدول الكلفة pricing-workbook.mjs:100 | GET /api/aqsa/v1/pricing/tenders/:id/export | op.pricing / SUHAIL_PRICE_ENGINE_ENABLED (مطفي) | — |
| ask-authorization-letter | كتاب تخويل (مسودة) → كتب وتعديل | حارث + المدير | index.html — index.html typeBox (:104) / app.mjs:567 -> handle :259 | POST /api/aqsa/v1/assistant/turn | MATRIX (owner,director) / AQSA_DEVICE_OPS | حساس |
| ask-extension-letter | كتاب تمديد (مسودة) → كتب وتعديل | حارث + المدير | index.html — index.html typeBox (:104) / app.mjs:567 -> handle :259 | POST /api/aqsa/v1/assistant/turn | MATRIX (owner,director) / AQSA_DEVICE_OPS | حساس |
| ask-prepare-package | جهّز حزمة العطاء → المصنع والحزم | حارث + المدير | index.html — index.html typeBox (:104) / app.mjs:567 -> handle :259 | POST /api/aqsa/v1/assistant/turn | op.package.build + قرار «ندخل» موقّع / AQSA_DEVICE_OPS | حساس |
| ask-print | اطبع (وثيقة محفوظة) → طباعة | حارث + المدير | index.html — index.html typeBox (:104) / app.mjs:567 -> handle :259 | POST /api/aqsa/v1/assistant/turn | MATRIX request_print (owner,director) / AQSA_DEVICE_OPS | حساس |
| ask-laptop-report | تقرير حالة اللابتوب → اللابتوب والطابعة | حارث + المدير | index.html — بطاقة data-command index.html:150 + index.html typeBox (:104) / app.mjs:567 -> handle :259 | POST /api/aqsa/v1/assistant/turn | op.laptop.basic / AQSA_DEVICE_OPS | — |
| ask-printers | الطابعات → اللابتوب والطابعة | حارث + المدير | index.html — index.html typeBox (:104) / app.mjs:567 -> handle :259 | POST /api/aqsa/v1/assistant/turn | op.laptop.basic / AQSA_DEVICE_OPS | — |
| ask-laptop-online | وين اللابتوب (متصل؟) → اللابتوب والطابعة | حارث + المدير | index.html — index.html typeBox (:104) / app.mjs:567 -> handle :259 | POST /api/aqsa/v1/assistant/turn | — | — |
| ask-laptop-connection-test | افحص اتصال اللابتوب → اللابتوب والطابعة | حارث + المدير | index.html — index.html typeBox (:104) / app.mjs:567 -> handle :259 | POST /api/aqsa/v1/assistant/turn | AQSA_DEVICE_OPS | — |
| files-print-direct | اطبع ملف مباشرة (تأكيد مرتين) → طباعة | حارث | files.html — printSend files.html:112 / src/files.mjs:148 | POST /office/part؛ POST /office/commit (cmd printfile) | op.print (الخادم القديم: مالك) | حساس |
| roundtrip-original | اختر الأصل وانزله للتعديل → كتب وتعديل | حارث | files.html — roundtripOriginal files.html:58,61 / src/files.mjs:250,256 | — | op.files | — |
| roundtrip-edited | ارجع النسخة المعدّلة وعاينها → كتب وتعديل | حارث | files.html — roundtripEdited files.html:68-72 / src/files.mjs:253,258 | — | op.files | — |
| roundtrip-send | أرسل الأصل أو المعدّل للوارد → كتب وتعديل | حارث | files.html — roundtripSave* files.html:62,81 / src/files.mjs:259-260 | POST /office/part؛ POST /office/commit (cmd inboxfile) | op.files | حساس |
| roundtrip-print | اطبع النسخة المعدّلة → طباعة | حارث | files.html — roundtripPrint files.html:82 / src/files.mjs:261 | POST /office/part؛ POST /office/commit (cmd printfile) | op.print | حساس |
| roundtrip-receipt | نزّل سجل نسخ المستند JSON → كتب وتعديل | حارث | files.html — roundtripReceipt files.html:86 / src/files.mjs:269 | — | — | — |
| edit-browse | تصفح مجلدات الكتب بلابتوب المصنع → كتب وتعديل | حارث | edit.html — pathBox/browseGo edit.html:33 / src/doc-edit.mjs:82-94 | POST /office/pc (target factory, roots/ls)؛ GET /office/pc?id= | op.documents.edit (ويحتاج رمز المكتب) | حساس |
| edit-open-paragraphs | افتح كتاب واعرض فقراته → كتب وتعديل | حارث | edit.html — openDoc src/doc-edit.mjs:101-103 | POST /office/pc (office doc_paras/doc_versions) | op.documents.edit (ويحتاج رمز المكتب) | حساس |
| edit-replace-paragraph | غيّر فقرة أو احذفها → كتب وتعديل | حارث | edit.html — paraReplace/paraDelete edit.html:53 / src/doc-edit.mjs:221,228 | POST /office/pc (office doc_edit dry) | op.documents.edit (ويحتاج رمز المكتب) | حساس |
| edit-sentence-command | اطلب تعديل بجملة (تاريخ/مبلغ/استبدال/سعر بند) → كتب وتعديل | حارث | edit.html — sentence edit.html:55 / src/doc-edit.mjs:232 + doc-edit-core.mjs:24 | POST /office/pc (office doc_edit dry) | op.documents.edit (ويحتاج رمز المكتب) | حساس |
| edit-apply | اعتمد وسوّي نسخة جديدة → كتب وتعديل | حارث | edit.html — applyEdit edit.html:61 / src/doc-edit.mjs:153,240 | POST /office/pc (office doc_edit) | op.documents.edit (ويحتاج رمز المكتب) | حساس |
| edit-revert | ارجع للنسخة السابقة → كتب وتعديل | حارث | edit.html — revertDoc edit.html:39 / src/doc-edit.mjs:167 | POST /office/pc (office doc_revert) | op.documents.edit (ويحتاج رمز المكتب) | حساس |
| edit-preview-pdf | حوّل النسخة الحالية لـ PDF وعاينها → كتب وتعديل | حارث | edit.html — previewBtn edit.html:68 / src/doc-edit.mjs:180 | POST /office/pc (office doc_preview, get) | op.documents.edit (ويحتاج رمز المكتب) | حساس |
| edit-download | نزّل النسخة الحالية → كتب وتعديل | حارث | edit.html — downloadDoc edit.html:39 / src/doc-edit.mjs:191 | POST /office/pc (get) | op.documents.edit (ويحتاج رمز المكتب) | حساس |
| edit-pdf-tools | أدوات PDF (مسح صفحات/تدوير/قص/دمج) → كتب وتعديل | حارث | edit.html — pdfGo edit.html:79-90 / src/doc-edit.mjs:207 | POST /office/pc (office pdf_*) | op.documents.edit (ويحتاج رمز المكتب) | حساس |
| finish-connect-local | اربط محرك التنسيق المحلي → كتب وتعديل | حارث + المدير | finish.html — finishConnect finish.html:30 / src/finish-file.mjs:138 | (محلي) GET http://127.0.0.1:port/api/documents/capabilities | — | — |
| finish-format | رتّب الملف وطلّع Word / PDF → كتب وتعديل | حارث + المدير | finish.html — finishForm finish.html:45 / src/finish-file.mjs:204 | (محلي) POST 127.0.0.1/api/documents/format | — | — |
| finish-save-preset | احفظ التنسيق للمرة الجاية → كتب وتعديل | حارث + المدير | finish.html — finishSavePreset finish.html:46 / src/finish-file.mjs:231 | — | — | — |
| finish-ai-wording | اقتراح صياغة بالذكاء (فقرة) → كتب وتعديل | حارث + المدير | finish.html — finishAiSuggest finish.html:56 / src/finish-file.mjs:170 | POST /api/aqsa/v1/suhail/wording/suggest | role owner/director يدوي / SUHAIL_BRAIN_V2_ENABLED + SUHAIL_PAID_ROUTINE_ENABLED | ذكاء مدفوع |
| finish-ai-approve | اعتمد الصياغة المقترحة → كتب وتعديل | حارث + المدير | finish.html — finishAiApprove finish.html:59 / src/finish-file.mjs:196 | — | — | — |
| legacy-ai-jobs-board | طابور مهام المساعدين (Claude/ChatGPT/Codex) → مهام الذكاء | حارث | hq.html [قديم] + nexus.html [قديم] — page-assistants hq.html:357 / nexus.html:234; newJob :559, pasteResult :556, confirmCancel :557 | GET /office/ai؛ POST /office/ai (create/result/status) | رمز المالك / LEGACY | — |
| legacy-bot-requests | طلبات البوت: عرض وبحث وتقرير → طلبات البوت | حارث | hq.html [قديم] + office.html [قديم] + nexus.html [قديم] — page-requests hq.html:356 / office.html:519 / nexus.html:283 | GET /office/data?what=requests | رمز المالك / LEGACY | — |
| legacy-activity-csv | تصدير سجل النشاط CSV → سجل النشاط | حارث + المدير | hq.html [قديم] — export-activity hq.html:366 | — | رمز المكتب / LEGACY | — |
| legacy-reports-bi | تقارير جاهزة للقرار (طباعة/تصدير) → تقارير | حارث + المدير | hq.html [قديم] — page-reports hq.html:363, renderReports :591 | — | رمز المكتب / LEGACY | — |
| legacy-services-status | حالة الخدمات ومعلومات الجلسة → فحص المنظومة | حارث | hq.html [قديم] — page-settings hq.html:367 | GET /office/api | رمز المالك / LEGACY | — |
| legacy-laptop-status-hero | حالة اللابتوب وآخر اتصال + فحص → اللابتوب والطابعة | حارث | hq.html [قديم] + office.html [قديم] + nexus.html [قديم] — pc-check hq.html:358 / hero-status office.html:408 / nexus.html:257 | POST /office/pc (status)؛ GET /office/api | رمز المالك / LEGACY | — |
| legacy-laptop-docs-expiry | فحص المستمسكات الي تنتهي (60 يوم) → اللابتوب والطابعة | حارث | hq.html [قديم] + office.html [قديم] — PC_QUICK hq.html:561 / office.html:427 (cmd docs) | POST /office/pc (docs)؛ POST /office/cmd (docs) | رمز المالك / LEGACY | حساس |
| legacy-laptop-roots | المجلدات المسموحة باللابتوب → اللابتوب والطابعة | حارث | hq.html [قديم] — PC_QUICK hq.html:561 | POST /office/pc (roots) | رمز المالك / LEGACY | — |
| legacy-laptop-log | سجل برنامج اللابتوب (لا يُستعمل من الجلسة) → اللابتوب والطابعة | حارث | hq.html [قديم] — PC_QUICK hq.html:561 | POST /office/pc (log) | رمز المالك / LEGACY | — |
| legacy-laptop-clear-queue | صفّي طابور الطباعة العالق → اللابتوب والطابعة | حارث | hq.html [قديم] — PC_QUICK hq.html:561 | POST /office/pc (clear_queue) | رمز المالك + موافقة تلغرام / LEGACY | حساس |
| legacy-laptop-screenshot | صورة شاشة اللابتوب → اللابتوب والطابعة | حارث | hq.html [قديم] — PC_QUICK hq.html:561 | POST /office/pc (screenshot) | رمز المالك + موافقة تلغرام / LEGACY | حساس |
| legacy-printer-card | حالة طابعة EPSON → اللابتوب والطابعة | حارث | hq.html [قديم] — page-print hq.html:417, renderPrint :671 | POST /office/pc (printers) | رمز المالك / LEGACY | — |
| legacy-print-test-page | اطبع صفحة تجربة → طباعة | حارث | office.html [قديم] — data-cmd=print office.html:429,454 | POST /office/cmd (print) | رمز المالك / LEGACY | حساس |
| legacy-laptop-lock | اقفل شاشة اللابتوب → اللابتوب والطابعة | حارث | office.html [قديم] — data-cmd=lock office.html:471-474 | POST /office/cmd (lock) | رمز المالك / LEGACY | حساس |
| legacy-laptop-sleep | نوّم اللابتوب → اللابتوب والطابعة | حارث | office.html [قديم] — data-cmd=sleep office.html:471-474 | POST /office/cmd (sleep) | رمز المالك / LEGACY | حساس |
| legacy-laptop-restart | أعد تشغيل اللابتوب → اللابتوب والطابعة | حارث | office.html [قديم] — data-cmd=restart office.html:471-474 | POST /office/cmd (restart) | رمز المالك / LEGACY | حساس |
| legacy-laptop-shutdown | طفّي اللابتوب → اللابتوب والطابعة | حارث | office.html [قديم] — data-cmd=shutdown office.html:471-474 | POST /office/cmd (shutdown) | رمز المالك / LEGACY | حساس |
| legacy-laptop-screen-text | رسالة تطلع على شاشة اللابتوب → اللابتوب والطابعة | حارث | office.html [قديم] — askf office.html:468 (cmd text) | POST /office/cmd (text) | رمز المالك / LEGACY | حساس |
| legacy-laptop-volup | علّي صوت اللابتوب → اللابتوب والطابعة | حارث | office.html [قديم] — data-cmd=volup office.html:485-487 | POST /office/cmd (volup) | رمز المالك / LEGACY | حساس |
| legacy-laptop-voldown | نزّل صوت اللابتوب → اللابتوب والطابعة | حارث | office.html [قديم] — data-cmd=voldown office.html:485-487 | POST /office/cmd (voldown) | رمز المالك / LEGACY | حساس |
| legacy-laptop-volmute | سكّت / شغّل صوت اللابتوب → اللابتوب والطابعة | حارث | office.html [قديم] — data-cmd=volmute office.html:485-487 | POST /office/cmd (volmute) | رمز المالك / LEGACY | حساس |
| legacy-tender-request-xlsx | دز طلب مناقصة xlsx للمصنع → المصنع والحزم | حارث | office.html [قديم] — drop-tender office.html:459-464 (cmd tender) | POST /office/upload (tender)؛ POST /office/commit (tender) | رمز المالك / LEGACY | حساس |
| legacy-laptop-feed | سجل أوامر ونتائج اللابتوب → سجل النشاط | حارث | office.html [قديم] + hq.html [قديم] + nexus.html [قديم] — feed-laptop office.html:491 / pc-feed hq.html:358 / nexus.html:276 | GET /office/api | رمز المالك / LEGACY | — |

## الحساب (account) — 11

| id | الوظيفة | منو يوصلها | وين اليوم (file:line) | API | البوابة/العلم | علامات |
|---|---|---|---|---|---|---|
| login-pin | دخول برمز الحساب → تسجيل الدخول | حارث + المدير | login.html — نموذج الرمز login.mjs:16 | POST /api/aqsa/v1/session/login؛ GET /api/aqsa/v1/session | AQSA_LIVE_ENABLED | — |
| login-remember-device | تذكّر هذا الجهاز → تسجيل الدخول | حارث + المدير | login.html — خانة remember login.mjs:5,21 | POST /api/aqsa/v1/session/login؛ POST /api/aqsa/v1/session/resume | AQSA_TRUSTED_DEVICES_ENABLED | حساس |
| logout | تسجيل الخروج → القائمة / الحساب | حارث + المدير | index.html — زر logout app.mjs:569 / index.html:50 | POST /api/aqsa/v1/session/logout | — | — |
| session-auto-resume | دخول تلقائي من جهاز متذكَّر → تلقائي | حارث + المدير | كل الصفحات — GET /session يرجّع الجلسة لحاله session.mjs:90 | GET /api/aqsa/v1/session | AQSA_TRUSTED_DEVICES_ENABLED | — |
| step-up-pin | تأكيد بالرمز للإجراء الحساس → الأجهزة | حارث | devices.html — نافذة pinBox devices.mjs:34 (403 STEP_UP_REQUIRED) | POST /api/aqsa/v1/session/step-up | admin.devices / AQSA_STEP_UP_ENABLED | حساس |
| my-devices | أجهزتي المتذكَّرة → أجهزتي | حارث + المدير | devices.html — قائمة الأجهزة devices.mjs:98 | GET /api/aqsa/v1/session/devices | op.devices.self / AQSA_TRUSTED_DEVICES_ENABLED | — |
| my-device-revoke | إلغاء جهاز واحد → أجهزتي | حارث + المدير | devices.html — زر «إلغاء الجهاز» devices.mjs:76 | POST /api/aqsa/v1/session/devices/revoke | op.devices.self / AQSA_TRUSTED_DEVICES_ENABLED | حساس |
| my-devices-revoke-others | اطلع من أجهزتي الثانية → أجهزتي | حارث + المدير | devices.html — زر revokeAll devices.mjs:143 | POST /api/aqsa/v1/session/devices/revoke-all | op.devices.self / AQSA_TRUSTED_DEVICES_ENABLED | حساس |
| theme-toggle | فاتح / غامق → القائمة / الحساب | حارث + المدير | tenders.html — زر theme tender-screen.mjs:206 (localStorage) | — | — | — |
| pwa-install | نزّل التطبيق للجهاز → القائمة / الحساب | حارث + المدير | tenders.html — زر install tender-screen.mjs:214 | — | — | — |
| legacy-browser-notify | تنبيه بالمتصفح → القائمة / الحساب | حارث + المدير | hq.html [قديم] — notify-perm hq.html:366 | — | رمز المكتب / LEGACY | — |

## يتشال (الصوت ووجه سُهيل) (removed) — 13

| id | الوظيفة | منو يوصلها | وين اليوم (file:line) | API | البوابة/العلم | علامات |
|---|---|---|---|---|---|---|
| voice-mic-toggle | دوس على وجه سُهيل ويسمعك → يتشال: الكتابة + الأزرار | حارث + المدير | صوت فقط: زر suhail index.html:75 / app.mjs:226,566 | POST /api/aqsa/v1/suhail/voice/listen | OPENAI_API_KEY + SUHAIL_VOICE | ذكاء مدفوع |
| voice-wake-word | كلمة «سهيل» للانتباه → يتشال: الكتابة + الأزرار | حارث + المدير | صوت فقط: isWakeWord office-intents.mjs:11 / app.mjs:181 | — | — | — |
| voice-realtime-chat | محادثة مباشرة بالصوت → يتشال: الكتابة + الأزرار | حارث + المدير | صوت فقط: realtime-voice.mjs / app.mjs:229 | GET /api/aqsa/v1/suhail/voice/realtime/status؛ POST /api/aqsa/v1/suhail/voice/realtime/call؛ POST /api/aqsa/v1/suhail/voice/realtime/end | SUHAIL_REALTIME + OPENAI_API_KEY | ذكاء مدفوع |
| voice-server-tts | نطق الردود بصوت الخادم → يتشال: الرد يطلع نص | حارث + المدير | صوت فقط: server-voice.mjs:46 / app.mjs:82 | POST /api/aqsa/v1/suhail/voice/speak؛ GET /api/aqsa/v1/suhail/voice/status | OPENAI_API_KEY + SUHAIL_VOICE | ذكاء مدفوع |
| voice-browser-tts | نطق الردود بصوت المتصفح → يتشال: الرد يطلع نص | حارث + المدير | صوت فقط: speech controller app.mjs:65,94 | — | — | — |
| voice-read-tender-aloud | اقرا تفاصيل المناقصة بصوت → يتشال: التفاصيل بالصفحة | حارث + المدير | index.html — readRow app.mjs:455 (أمر «اقرا») | — | — | — |
| voice-sound-check | افحص الصوت → يتشال | حارث + المدير | index.html — board.mjs:93 / app.mjs:287 (أمر «افحص الصوت») | — | — | — |
| voice-stop-speaking | وقّف الكلام → يتشال | حارث + المدير | index.html — stopSpeech app.mjs:99 (أمر «وقف») | — | — | — |
| voice-notification-alert | تنبيه صوتي «عندك إشعار جديد» → يرجع: شارة إشعارات بالرئيسية | حارث + المدير | صوت فقط: checkNotifications app.mjs:365 | GET /api/aqsa/v1/suhail/notifications/unread-count | SUHAIL_NOTIFICATIONS_V2_ENABLED | — |
| avatar-face-states | وجه سُهيل وحالاته (يسمع/يفكر/يحچي) → يتشال | حارث + المدير | صوت فقط: svg suhail index.html:75-94 / face() app.mjs:47 | — | — | — |
| avatar-greeting | ترحيب صوتي باسم المستخدم → يرجع: ترحيب نصي بالرئيسية | حارث + المدير | صوت فقط: welcome app.mjs:205 + greeting dashboard.mjs:10 | — | — | — |
| legacy-laptop-push-to-talk | اتكلم من اللابتوب (تسجيل صوت للسماعات) → يتشال: بديله «رسالة للشاشة» نصية | حارث | office.html [قديم] — talk office.html:481 (cmd voice) | POST /office/upload (voice) | رمز المالك / LEGACY | حساس |
| legacy-office-3d | المكتب ثلاثي الأبعاد → يتشال (عرض فقط) | حارث + المدير | hq.html [قديم] + office.html [قديم] — page-office hq.html:368 / v-office3d office.html:529 / office3d.js | — | رمز المكتب / LEGACY | — |

## خارج التطبيق (يبقى كما هو)
- تلغرام المدير: «✅ اطبعه / ↩️ رجّعه» (ينرسل من `bridge.py deliver --manager`، والضغطة `pcpr:` يمسكها الوسيط ويحط أمر الطباعة).
- موافقات اللابتوب الحساسة بتلغرام حارث: «✅ نفّذ / ❌ ارفض» (`lvok:` / `lvno:`) و`off:status`.
- النشرة الصباحية 7:50 للمدير، تنبيهات المناقصات الجديدة لحارث (`itp:seen`)، تذكير الكفالات 30/14/7.
- طلبات البوت (Apps Script/الوسيط)، `bridge.py` والمصنع (`factory_agent.py`)، وأداة MCP `/mcp` لـ Claude.

## ملاحظات
### أهم نتيجة
- **قرار المدير «ندخل / لا ندخل» موجود بالقديم بس**: `hq.html:508` يستدعي `POST /office/decide` برمز المدير فقط (`worker.js:1393`: «القرار للمدير بس»). سُهيل ماكو عنده واجهة قرار (المنفّذ يرد «من شاشة القرارات بالتطبيق» `executor.mjs` enter_tender، و`service.mjs:74` يكتب «ماكو موافقات بالمتصفح»). إذا انسحبت الصفحات القديمة بدون بديل المدير يفقد القرار وقائمة القرارات المعلّقة وتحليل المناقصة اللي يراجعه قبل ما يوافق.

### تعارضات بين الواجهة والخادم
- **المدير يشوف بالواجهة أشياء ما تشتغل له**: `SUHAIL_RBAC_V2=1` يعطيه `op.files/op.print/op.documents.edit/op.tenders.study/op.laptop.basic/op.package.build/op.pricing/op.register/op.knowledge.approve`، وروابط `study/edit/finish/files/pricing` ظاهرة دائماً. لكن `/office/part` و`/office/commit` و`/office/pc` و`/office/ai` تقبل جلسة `role==='owner'` أو رمز OFFICE_PIN بس (`worker.js:905-915`، `laptopDenied` يرفض رمز المدير). فالرفع والطباعة المباشرة والدراسة والتعديل = حارث فعلياً، وعلى هذا الأساس كتبت الدور بالجدول.
- **`CLAUDE.md` يگول أزرار اللابتوب والحزم لحارث بس، والـ V2 يعطي المدير `op.laptop.basic` و`op.package.build`** (طلبات سُهيل بالكتابة «جهّز حزمة العطاء»، «تقرير اللابتوب»، «اطبع»). لازم حارث يأكد: هل هذا مقصود؟ الحزمة تحتاج قرار «ندخل» موقّع، والطباعة بالكتابة تمر بـ `MATRIX` (`aqsa-executor/policy.mjs`).
- **التسجيل: نتائج المناقصات** حسب قرار 2026-10-31 يسجلها حارث، بس `op.register` للمدير أيضاً بـ V2 (واجهة السجل تظهر له).

### تكرار
- شاشتين للمناقصات: `tenders.html` (المسار الحالي للأمر «اعرض المناقصات») و«المرصد» داخل `index.html:162` (نتائج طلب سُهيل + فلتر التقييم 🟢🟡🔴 اللي ما موجود بـ tenders.html).
- الأرشيف 3 مرات: `archive.html` (قراءة + طباعة)، بحث الدرايف داخل `files.html:39`، والقديم `hq.html` page-documents (على لابتوب المكتب).
- الطباعة 5 مرات: `archive.html`، `files.html:112`، `files.html:82` (round-trip)، بالكتابة «اطبع»، وقديم hq/office/nexus.
- «حالة اللابتوب»: بالكتابة، وبطاقة «المزيد»، وقديم hq/office/nexus.
- `/aqsa-live/` (index/tenders/ai-costs) ما زال يتخدم بنفس الوسيط وهو نسخة أقدم من المرصد وكلفة الذكاء (`/api/aqsa/v1/owner/ai-usage` يستعمله هو بس).
- `src/commands.mjs` (COMMAND_GROUPS وQUICK وAPP_PAGES) ما يستورده أي صفحة، فقط `test/commands.test.mjs`. أزرار «القرارات» و«الإشعارات» فيه تشير لـ `/hq#...`.
- اقتراح الصياغة: `finish-ai-wording` (فقرة) و`ai-provider-test` (سؤال حر) يوصلون لنفس مزود الذكاء بمسارين مختلفين.

### بلا فحص صلاحية (أو فحص دور باليد)
- `get_laptop_status` و`check_laptop_connection` (`executor.mjs`) بلا `can()` (requireUser بس): المدير يگدر يسأل «وين اللابتوب».
- البحث/التفاصيل/التحليل/الكلفة/الموردين/المستندات بالكتابة: requireUser بس (على مستوى المسار ماكو `op.tenders.read` عند `/api/aqsa/v1/tenders` ولا `/assistant/turn`؛ ما تتبعت فحوص داخل المنفّذ).
- `/suhail/wording/suggest` و`/suhail/ai/providers` و`/suhail/voice/*`: فحص `role in [owner,director]` يدوي.
- `/office/*` (رفع، طباعة، دراسة، تعديل، قرار): رمز المكتب/المدير أو جلسة المالك، مو `can()`.
- طباعة الأرشيف (`archive/print`) تمر بضغطتين بالواجهة وبدون موافقة تلغرام، حتى للمدير بـ V2.
- الإشعارات: `verifySession` بس.

### ما انفحص أو ما اكو إله واجهة
- المتغيرات اللي من لوحة Cloudflare (`keep_vars:true`) ما نشوفها بالملف: `AQSA_DEVICE_OPS` (تحدد إذا مسودة الكتب والطباعة وتقرير اللابتوب فعلاً تتنفذ)، `LEGACY_UI_REDIRECT`، `CANONICAL_ORIGIN`، وجود `OPENAI_API_KEY` (الصوت) و`ANTHROPIC_API_KEY`، `SUHAIL_VOICE`. كل «مطفي» بالجدول مبني على غياب العلم من `wrangler.jsonc` فقط.
- هل هجرات 006–014 انطبقت فعلاً: التعليق بـ `wrangler.jsonc` يگول انطبقت 006–011 و013–014؛ ما فحصت D1.
- هل «حللها» و«احسب كلفتها» يصرفون من سقف الذكاء؟ يمرون بـ `business port` (aqsa-core) وما تتبعته؛ علّمت بس الأسئلة الحرة والدراسة والـ Batch والتسعير والصياغة والصوت `paid_ai`.
- مسارات API بدون واجهة: `/session/company` (دالة switchCompany موجودة وما أحد ينادي عليها)، `/suhail/memory/*`، `/suhail/knowledge/*`، `/r20/procedures/*`، `/r19/*`، `/suhail/notifications/*/read|preferences|push-subscriptions`، `/approvals/:id/decision` و`/jobs/:id/cancel`، `/suhail/documents/rules-note`، `/review`، `/suhail/drive/config`، `/evidence/sources`. لا تنحسب وظائف للمستخدم.
- أرقام أسطر `hq.html`/`office.html`/`nexus.html` تقريبية لبعض الأزرار (مجموعة الأزرار نفسها مؤكدة من القراءة).
- لابتوب المكتب: أوامر `PC_OPS` الباقية (`copy`, `zip`, `find`, `pdf`, `tender`, `check`) تظهر بصفحة الملفات القديمة بس؛ ما جرّبت كل واحد.
