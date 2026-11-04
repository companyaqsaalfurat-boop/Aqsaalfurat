# نقل البوت للوسيط — الجرد (بطاقة D، الخطوة 1)

> هذا الجرد كتبته جلسة بطاقة D يوم 2026-11-04 من كود `bot/apps-script/*.gs` (2,041 سطر) و`bot/cloudflare/worker.js` و`bot/bridge.py`.
> الهدف: كل شي بهذا الجدول ينتقل لـ `bot/cloudflare/aqsa-bot/` بنفس السلوك اللي يشوفه الناس، وApps Script يصغر لـ«باب الدرايف» بس.
> العمود «ينتقل لـ» يگول وين يروح كل شي. «باب» = باب الدرايف الجديد (`bot/apps-script-drive/`)، «D1» = جداول `aqsa_bot_*`، «KV» = `OFFICE_KV`.

## 1. شلون يمشي هسة

```
تلغرام ─webhook─► الوسيط (Cloudflare)
                   ├─ pcpr:  off:status  lvok:/lvno:  pcok:/pcno:   ← يمسكها الوسيط بنفسه
                   └─ الباقي ─► Apps Script doPost(?tg=TG_SECRET)  ← كل منطق البوت هنا
Apps Script ─► الوسيط: /office/itp  /office/status  /office/push  (هيدر X-Bot-Secret = TG_SECRET)
bridge.py ─► Apps Script doPost {api_key=BOT_KEY, action}  ← الطلبات بجدول «طابور بوت أقصى الفرات»
الوسيط ─► Apps Script: notify (تنبيه المدير بالمناقصات الجديدة) و list/tenders_list (/office/data)
```

## 2. الإعدادات (Script Properties) وين تروح

| الخاصية | شنو | ينتقل لـ |
|---|---|---|
| TELEGRAM_TOKEN | رمز البوت | موجود أصلاً بالوسيط `TG_TOKEN` |
| TG_SECRET | سر الـ webhook، وهيدر X-Bot-Secret | موجود أصلاً بالوسيط |
| API_KEY | مفتاح bridge.py (BOT_KEY) | موجود بالوسيط `API_KEY`؛ يصير مفتاح `/bot/api`، ونفسه مفتاح باب الدرايف |
| ALLOWED_IDS | الموظفين | KV `bot:cfg` (يتغير بـ /add /remove)؛ أول مرة يتعبى من متغير `BOT_ALLOWED_IDS` |
| OWNER_ID | صاحب البوت | موجود بالوسيط `OWNER_ID` (ما يتغير إلا من الإعدادات، مثل هسة) |
| MANAGER_ID | المدير | KV `bot:cfg` (يتغير بـ /manager)؛ أول مرة من متغير `BOT_MANAGER_ID` |
| WATCH_IDS | المراقبين | KV `bot:cfg` (/watch /unwatch)؛ أول مرة من `BOT_WATCH_IDS` |
| PRINTER_EMAIL | طباعة Epson بالإيميل (احتياط) | باب الدرايف (MailApp)؛ بس إذا الوسيط ما يكدر يطبع باللابتوب. **ملاحظة:** هسة ما ينستعمل لأن WORKER_URL مضبوط |
| ROOT_FOLDER_ID | مجلد 09_طلبات_البوت | يبقى بباب الدرايف |
| SHEET_ID | جدول الطابور | يبقى بباب الدرايف (للقراءة بالنقل والوصولات بس) |
| WORKER_URL | رابط الوسيط | ما يحتاج بعد (الوسيط هو البوت) |
| LAST_BRIEF | نشرة Claude القديمة (tenders_sync) | KV `bot:last_brief` |
| ITP_SKIP | المناقصات «ما تهمنا» | KV `bot:itp_skip` (أول مرة ينقل بسكربت النقل) |
| ITP_EVAL | منو انطلب تقييمها ورقم الطلب | KV `bot:itp_eval` |
| REQ_COUNTER | عداد أرقام الطلبات | D1 (أعلى رقم باليوم من `aqsa_bot_requests`) |
| TG_OFFSET | وضع السحب القديم | يتقاعد (الوسيط webhook) |
| state_<chat> | حالة المحادثة | KV `bot:state:<chat>` بـ TTL يومين |

## 3. الدوال (كل ملف)

### Config.gs
| الدالة/الثابت | شنو تسوي | ينتقل لـ |
|---|---|---|
| ARCHIVE_FOLDER_ID | مجلد الأرشيف `18ypIM…` | الباب (والوسيط يعرفه كجذر التصفح) |
| COMPANIES (10 شركات) | أزرار «لأي شركة؟» بالاعتذار | الوسيط، نفس الترتيب (`co:<i>`) |
| APOLOGY_REASONS (4) | أزرار السبب (`reason:<i>`) | الوسيط |
| STATUS (8 حالات) | نصوص الحالة بالجدول | الوسيط ونفس النص بـ D1 |
| REQUEST_HEADERS (17 عمود) | أعمدة الطابور | أعمدة `aqsa_bot_requests` |
| RECEIPT_HEADERS | أعمدة الوصولات | الباب (يبقى بالجدول) |
| prop_/setProp_/idList_/allowedIds_ | قراءة الإعدادات | `bot:cfg` بـ KV |
| watchIds_ | المراقبين + صاحب البوت دائماً أول واحد | الوسيط |
| isOwner_ / isManager_ (مدير أو صاحب) / canSeeAll_ (مراقب أو مدير) | الصلاحيات | الوسيط، نفس المنطق بالضبط |

### Telegram.gs
| الدالة | ينتقل لـ |
|---|---|
| tg_/send_/edit_/answerCallback_ (HTML) | الوسيط (`tg` موجود، يحتاج parse_mode HTML وreply_markup) |
| sendDriveFile_ (sendDocument من الدرايف، حد 50 ميغا) | الوسيط: يجيب البايتات من الباب ويدز multipart بنفسه |
| downloadTelegramFile_ (getFile، حد 20 ميغا) | الوسيط ينزّل، ويرفع للباب (`put`) |
| escapeHtml_/rows_/btn_ | الوسيط |

### Bot.gs (نقطة الدخول والقوائم والخطوات)
| الدالة | شنو تسوي | مجموعة النقل |
|---|---|---|
| doPost | يفرّق: `api_key` = bridge.py، `?tg=` = تلغرام | 3.1 + 5 |
| doGet | «يشتغل ✅» | يبقى بالباب |
| isDuplicate_ | تجاهل update_id المكرر 6 ساعات (CacheService) | 3.1 (KV `bot:upd:<id>` TTL 6 ساعات) |
| handleUpdate_ | /myid، رفض الغريب ويطلّعله معرّفه، أوامر صاحب البوت، الأزرار، /start /menu «القائمة»، /cancel، الحالة | 3.1 |
| handleLoose_ | رسالة بلا خطوة: ملف = طلب جديد؛ «مناقصات كركوك» = من المنصة؛ المدير = بحث مباشر؛ غيره يسأل «طلب لو بحث؟» | 3.1 (+3.3 للمدير) |
| isPlainManager_ | المدير ومو صاحب البوت | 3.3 |
| showMenu_ | القائمة: المدير مختصرة (3 أزرار)؛ صاحب البوت + 🖥️ المكتب و📥 كل الطلبات و👑 الإدارة؛ المراقب + 📥 كل الطلبات | 3.1 + 3.3 |
| watchLog_ | سطر «👁️ فلان — …» لكل مراقب غير الفاعل | 3.7 |
| showAll_ | آخر 10 طلبات (للمدير والمراقب) ويه زر `rq:files:<id>` | 3.7 |
| sendRequestFiles_ | يدز مرفقات ونتائج طلب | 3.7 |
| FLOWS / FLOW_NAMES / ENTITIES | خطوات ask/search/apology/receipt؛ الجهات الخمس (`ent:<i>`) | 3.1 + 3.8 |
| startFlow_/stepName_/next_/ask_/summary_ | محرك الخطوات وأسئلتها وملخصها | 3.1 |
| handleCallback_ | موزّع الأزرار (الجدول بالقسم 4) | كل المجموعات |
| handleInput_ | الكتابة والملفات بكل خطوة، والملف المؤقت لمجلد «مؤقت» | 3.1 + 3.8 |
| discardStaged_ | يمسح ملفات «مؤقت» إذا انلغى | 3.1 (الباب `trash` بس لملفات «مؤقت» اللي سواها البوت) |
| submit_ | رقم طلب، مجلدات، ينقل المرفقات، صف بالجدول، رسالة لمقدم الطلب والمدير والمراقبين (ويه الملفات) | 3.1 |
| saveReceipt_ | الوصل لمجلد الوصولات/الشهر، صف بورقة الوصولات، نسخة للمراقبين | 3.8 |
| showMine_ | آخر 5 طلبات للشخص | 3.2 |
| handleManager_ | ✅ اطبعه / ↩️ رجّعه | 3.5 |
| finishReject_ | ملاحظة الإرجاع لمقدم الطلب | 3.5 |
| printRequest_ | الطباعة بإيميل Epson (احتياط) | 3.5 (الباب) |

### Storage.gs (الطابور والمجلدات والحالة)
| الدالة | شنو | ينتقل لـ |
|---|---|---|
| getState_ / setState_ / clearState_ | حالة المحادثة بـ Script Properties | KV `bot:state:<chat>` (`kvStore` بـ store.mjs) |
| sheet_ / rowToRequest_ / appendRequest_ / findRequest_ / listRequests_ / updateStatus_ | الطابور بالجدول | D1 `aqsa_bot_requests` (`requestStore`) |
| nextRequestId_ (REQ_COUNTER، قفل) | رقم الطلب | `requestStore.create` (أعلى seq + 1، والتعارض يعيد) |
| now_ | التاريخ بتوقيت بغداد | `nowText` بـ util.mjs |
| appendReceipt_ / receiptsFolder_ | الوصولات | الباب `receipt` (تبقى بورقة الوصولات) |
| rootFolder_ / childFolder_ / createRequestFolders_ | مجلدات الدرايف | الباب `mkreq` |

### دوال مساعدة صغيرة (نفس الشي بالوسيط)
mustFind_ (bot.mjs `mustFind`) · handleApi_ (api.mjs `handleApi`) · handleOwnerCommand_ / showAdmin_ / setIdList_ (admin.mjs) · searchArchive_ / shortName_ (search.mjs) · daysLeft_ / today_ / fmtCost_ / whenText_ / itpLink_ (util.mjs وtenders.mjs) · rowToTender_ / cellText_ / textColumns_ (ورقة المناقصات؛ صارت KV `bot:tenders`، وcellText_ بالباب) · tgUrl_ (telegram.mjs) · json_ / webAppUrl_ (تبقى بـ Apps Script، أدوات تنصيب).

### Search.gs (الأرشيف) — كله يحتاج DriveApp
| الدالة | ينتقل لـ |
|---|---|
| archiveFolders_ (كل مجلدات الأرشيف، كاش 6 ساعات، لحد 3000) | الباب `folders` (والوسيط يخزنها بـ KV 6 ساعات) |
| inArchive_ / archiveFolderIds_ | الباب (فحص قبل أي ملف ينرسل) |
| normalize_ / searchWords_ / FILLER_WORDS / searchVariants_ / titleScore_ / searchFolders_ | الوسيط (منطق نص بحت، نفس النتائج) |
| driveQuery_ + DriveApp.searchFiles | الباب `search` (ياخذ الصيغ ويرجّع الملفات اللي بالأرشيف) |
| runSearch_ | الوسيط (الرسالة والأزرار `fd:` `sf:` نفسها) |
| browseFolder_ (30 ملف، المخفي `97/98/99/09_`) | الوسيط + الباب `ls` |
| sendFoundFile_ (حد 45 ميغا، وزر 🖨️ لصاحب البوت) | الوسيط + الباب `get` |

### Tenders.gs
| الدالة | شنو | مجموعة |
|---|---|---|
| tendersSheet_/listTenders_/syncTenders_/findTender_/setTenderStatus_ | ورقة «المناقصات» القديمة (Claude يعبيها بـ tenders_sync) | 5 (KV `bot:tenders`؛ أو D1 إذا اندمجت بطاقة F) |
| openTenders_/tenderCard_/tenderButtons_ (`td:prep` `td:skip`)/showSheetTenders_/handleTenderButton_/pushBrief_/briefText_ | عرض القائمة القديمة (بس إذا المنصة ما ردت) | 3.4 |
| ITP_GOVS/GOV_ALIASES/TENDER_QUERY_WORDS/tenderQuery_ | «دزلي مناقصات كركوك» | 3.3 |
| showTenderQuery_ | جواب من المنصة (أول 10) | 3.3 |
| itpTenders_ (من `/office/itp`، بدون ITP_SKIP ولا المغلقة، كركوك أول) | 3.4 (يقرا KV `itp` مباشرة) |
| itpCard_/itpButtons_ (`ti:eval` `ti:skip` `ti:prep` لصاحب البوت)/siteButton_ (`/office#tenders`) | 3.4 |
| handleItpButton_ | «🔎 قيّمها» يسوي طلب (مرة وحدة لكل مناقصة)، «🚫» يشيلها، «📑 جهّز» لحارث | 3.4 |
| itpBriefText_/dailyTenderBrief/installDailyBrief (7:50 بغداد) | النشرة الصباحية للمدير | 3.9 (cron الوسيط) |
| showTenders_ | زر «📊 مناقصات اليوم» | 3.4 |

### Office.gs (المكتب، لحارث بس)
| الدالة | شنو | مجموعة |
|---|---|---|
| OFFICE_BUTTONS (print text lock sleep restart shutdown) | أزرار `off:*` | 3.6 |
| workerBase_/workerCall_ | Apps Script ينادي الوسيط | ما يحتاج (نفس الوسيط) |
| laptopLine_ (متصل إذا نبضة خلال 6 دقايق) / showOffice_ | شاشة 🖥️ المكتب | 3.6 |
| handleOfficeButton_ | `off:file` `off:tender` `off:form` `off:docs` `off:status` `off:text` `off:shutdown!` `off:restart!` `off:home` | 3.6 (`off:status` بالوسيط أصلاً) |
| pushOffice_ → `/office/push` | يصير نداء مباشر لـ `liveLaptop` (مهمة D1 موقّعة) | 3.6 |
| printBlob_ (حد 15 ميغا) / driveFileBlob_ (ملفات Google → PDF) / printArchiveFile_ (`pf:`) / inRequests_ | 3.6 + الباب `get?pdf=1` |
| handleOfficeInput_ (flow print/screen/tender) | 3.6 |
| printRequestOnLaptop_ (PDF أول، وإذا ماكو فالكل) | 3.5 |
| sendJobForm_ («طلب مناقصة.xlsx» بالدرايف) | 3.6 + الباب `byname` |

### Admin.gs — أوامر صاحب البوت (مجموعة 3.6)
`/admin` (اللوحة: المدير، الموظفين، المراقبين، عدد الطابور بكل حالة) · `/add` · `/remove` (ويشيله من المراقبين ويمسح حالته، وينبّه إذا هو المدير) · `/manager` (ويبلّغ المدير الجديد) · `/watch` · `/unwatch` · `/say` (لكل الموظفين والمدير عدا المرسل). المعرّف لازم أرقام، وما يكدر يضيف نفسه.

### Api.gs — أوامر bridge.py (الخطوة 5)
| action | المدخلات | شنو يرجّع | ينتقل لـ |
|---|---|---|---|
| list | status? (افتراضي «جديد»، "" = الكل) | `{requests:[…]}` بالأسماء الإنكليزية (id, created, type, chat_id, requester, company, number, entity, closing, price, reason, notes, folder_id, results_folder_id, status, status_note, updated) | D1 |
| files | id | `{request, files:[{id,name,mime,size,url}]}` من «مرفقات» | D1 `aqsa_bot_request_files` (kind=attachment) + الباب للبايتات |
| update | id, status, note?, notify? | `{request}`؛ notify يدز «ℹ️ id: الحالة» لمقدم الطلب | D1 |
| upload | id, name, mime, b64 | `{file_id, url}` بمجلد «النتائج» | الباب `put` + D1 (kind=result) |
| deliver | id, message, to_manager? | `{sent}`؛ رسالة + الملفات لمقدم الطلب؛ للمدير الملفات (إذا مو هو مقدم الطلب) + أزرار `mgr:ok`/`mgr:no`؛ نسخة لصاحب البوت بنفس الأزرار؛ الحالة «بانتظار موافقة المدير» أو «جاهز» | الوسيط |
| notify | target (manager / all / chat_id), text | `{sent}` | الوسيط |
| sendfile | target (manager / owner بس), name, mime, b64, caption? | `{sent:1, name}` | الوسيط (multipart مباشر) |
| tenders_sync | tenders, brief?, push? | `{added, updated, pushed?}` | الوسيط (KV) |
| tenders_list | — | `{tenders}` | الوسيط (KV) |

### Poll.gs / Worker.gs / Setup.gs
- startPolling/stopPolling/pollUpdates: وضع السحب القديم، **يتقاعد**.
- useWorker: يوجّه تلغرام للوسيط، **مسوّاة**؛ يبقى بالباب للرجوع بس.
- setup/setWebhook/deleteWebhook/webhookInfo/showConfig: تبقى بالباب (أدوات تنصيب).
- cleanTemp (يمسح «مؤقت» الأقدم من يومين): يبقى بالباب، والوسيط يناديه بالـ cron مرة باليوم.

## 4. كل الأزرار (callback_data)

| الزر | منو يشوفه | شنو يسوي | مجموعة |
|---|---|---|---|
| `menu:ask` `menu:search` `menu:apology` `menu:receipt` | الكل (المدير: search بس) | يبدي الخطوات | 3.1 / 3.8 |
| `menu:mine` | الكل | طلباتي | 3.2 |
| `menu:tenders` | الكل | مناقصات اليوم | 3.4 |
| `menu:all` | مدير، مراقب، صاحب | كل الطلبات | 3.7 |
| `menu:admin` | صاحب | لوحة الإدارة | 3.6 |
| `menu:office` | صاحب | المكتب | 3.6 |
| `menu:browse` | الكل | تصفح الأرشيف من الجذر | 3.1 |
| `loose:ask` `loose:search` | الكل | الرسالة الحرة تصير طلب أو بحث | 3.1 |
| `co:<i>` `ent:<i>` `reason:<i>` `notes:none` | اللي بالاعتذار | خطوات الاعتذار | 3.8 |
| `files:done` | اللي بالطلب | أرسل الطلب | 3.1 |
| `confirm:send` `confirm:restart` `confirm:cancel` | اللي بالخطوات | | 3.1 |
| `sf:<fileId>` | الكل | يدز ملف من الأرشيف | 3.1 |
| `fd:<folderId>` | الكل | يفتح مجلد | 3.1 |
| `rq:files:<id>` | مدير، مراقب | ملفات طلب | 3.7 |
| `mgr:ok:<id>` `mgr:no:<id>` | مدير، صاحب | اطبعه / رجّعه | 3.5 |
| `td:prep:<key>` `td:skip:<key>` | الكل (prep لصاحب) | القائمة القديمة | 3.4 |
| `ti:eval:<id>` `ti:skip:<id>` `ti:prep:<id>` | الكل (prep لصاحب) | مناقصات المنصة | 3.4 |
| `off:*` | صاحب | المكتب (`off:status` بالوسيط أصلاً) | 3.6 |
| `pf:<fileId>` | صاحب | اطبع ملف من الأرشيف أو النتائج | 3.6 |
| `pcpr:` `lvok:` `lvno:` `pcok:` `pcno:` | صاحب | **بالوسيط أصلاً** | — |
| زر رابط `🌐 كل المناقصات بالموقع` | الكل | `<الوسيط>/office#tenders` | 3.4 |

## 5. الأوامر المكتوبة
`/start` `/menu` «القائمة» (القائمة وتمسح الحالة) · `/cancel` · `/myid` (لأي أحد حتى الغريب) · أوامر صاحب البوت بالقسم 3 · أي نص يبدي بـ `/` وماله أمر = «اختار من القائمة 👇».

## 6. أوامر bridge.py اللي تعتمد على Apps Script
`list` `files` `update` `upload` `deliver` `notify` `sendfile` `tenders` `tenders-list` — كلها تنادي `BOT_URL` (Apps Script) بـ `BOT_KEY`. الباقي (`pc` `fx` `ai`) يروح للوسيط أصلاً بـ `PC_KEY`. بالخطوة 5 هذني التسعة يروحون لـ `<الوسيط>/bot/api` بنفس المدخلات والمخرجات، وإذا `BOT_URL` بعده Apps Script يشتغلن مثل هسة (رجوع).

**الوسيط نفسه يعتمد على Apps Script بمكانين:** `tellManagerViaBot` (تنبيه المدير بالمناقصات الجديدة، notify) و`/office/data?what=requests|tenders`. هذني ينتقلن ويه العلم.

## 7. أشياء غلط أو غريبة بالقديم (ما صلّحتها، بس سجلتها — حارث يقرر)
1. **الحالة تنحفظ بـ Script Properties** (`state_<chat>`)، وحدها 500 كيلو لكل الخصائص؛ ITP_SKIP وITP_EVAL بعد هناك. بالوسيط تصير KV ويه TTL فتنحل لحالها.
2. **«✅ اطبعه» يدز رسالة لكل ملف**: `printRequestOnLaptop_` ينادي `printBlob_` → `pushOffice_` لكل ملف، فالمدير يوصله «📤 انرسل للابتوب: …» بعدد الملفات، وكل وحدة تروح للمراقبين (`watchLog_`) لأن المدير مو صاحب البوت. بالوسيط أخليها رسالة وحدة بالمجموع إلا إذا حارث يريد نفس القديم. (تغيير صغير بالشكل؛ مكتوب هنا حتى يوافق.)
3. **حالة اللابتوب بشاشة 🖥️ المكتب** (`laptopLine_`) تقرا `seen` من KV القديم، والنبضة هسة تروح لـ D1 (AQSA LIVE)، فممكن تطلع «🔴 مطفي» واللابتوب شغّال. بالوسيط أقراها من D1 (نفس `off:status`).
4. **تنبيه المدير بالمناقصات الجديدة** يمر بـ Apps Script (`tellManagerViaBot`) لأن الوسيط ما يعرف MANAGER_ID. بالنقل يصير مباشر.
5. **`showMenu_(chatId)` يعامل رقم المحادثة كرقم الشخص** (صح بالخاص بس). البوت ما ينستعمل بكروبات، فخليته نفسه.
6. **رسالة ↩️ رجّعه بدون نص** (إذا المدير دز صورة بدل كتابة) تسجّل «بدون ملاحظة» بالجدول بس توصل لمقدم الطلب فارغة. بالنقل أخلي الرسالة تگول «بدون ملاحظة».
7. **CLAUDE.md يگول النشرة 7:50 بالوسيط (`dailyTenderBrief`)**، بس هي فعلياً مشغّل Apps Script (`installDailyBrief`). لازم بعد التفعيل يتشال المشغّل من Apps Script حتى ما توصل النشرة مرتين (مكتوب بخطوات حارث).
8. **`/office/data?what=requests`** يجيب الطلبات من Apps Script كل دقيقتين (بطيء). بالنقل يقرا D1.
9. **إيميل الطابعة (PRINTER_EMAIL)** طريق احتياط ما ينستعمل هسة. ما راح أنقله للوسيط؛ إذا الوسيط ما يكدر يطبع، الحالة تصير «موافق عليه» ويه السبب (نفس ما يصير هسة إذا فشل).

## 8. باب الدرايف (Apps Script الصغير) — أوامره
كلها POST بـ `API_KEY`، ترجّع JSON. بس جوّا الأرشيف ومجلد 09_طلبات_البوت.

| الأمر | شنو |
|---|---|
| `folders` | كل مجلدات الأرشيف `{id,name,parent}` |
| `search {variants}` | ملفات الأرشيف اللي تطابق الصيغ (نفس `driveQuery_`) |
| `ls {folder}` | ملفات مجلد |
| `get {file, pdf?}` | بايتات ملف b64 (ملفات Google → PDF)، ويرفض اللي برّا الأرشيف والطلبات |
| `byname {name}` | ملف باسمه («طلب مناقصة.xlsx») |
| `put {folder|request+kind, name, mime, b64}` | يرفع ملف (مرفقات، نتائج، مؤقت، وصولات، نسخ D1) |
| `mkreq {id,type,company,number}` | مجلدات الطلب (`مرفقات` و`النتائج`) |
| `trash_temp {files}` | يمسح من «مؤقت» بس (النقل للمرفقات صار جوّا `mkreq`) |
| `clean_temp` | يمسح ملفات «مؤقت» الأقدم من يومين (بدل مشغّل cleanTemp؛ الوسيط يناديه يومياً 4 الصبح) |
| `bot_settings` | الموظفين والمدير والمراقبين وITP_SKIP وITP_EVAL والمناقصات المنتقاة (لسكربت النقل) |
| `receipt {…}` | صف بورقة الوصولات |
| `sheet_requests` | كل صفوف الطابور (لسكربت النقل لمرة وحدة) |
| `backup {name, json}` | يحط نسخة D1 بـ `99_قديم_ومكرر/نسخ D1` |

## 9. ترتيب الشغل (من البطاقة) — كله خلص (2026-11-04)
1. ✅ هذا الجرد.
2. ✅ migration `bot/cloudflare/aqsa-executor/aqsa_executor_005_bot_requests_REVIEW_ONLY.sql` (**انطبق على `suhail-live` يوم 2026-11-04 بموافقة حارث**: جدولين فارغين و3 فهارس).
3. ✅ وحدة `bot/cloudflare/aqsa-bot/` (bot، search، tenders، office، admin، api، store، drive، telegram، backup). المجموعات 3.1 → 3.9 كلها، وفحوصها `tests/bot-*.test.mjs` بتحديثات تلغرام وهمية.
4. ✅ باب الدرايف `bot/apps-script-drive/Gate.gs`. ينحط **ويه** البوت القديم بنفس `bot/single/Code.gs` (حتى الرجوع يبقى يشتغل)، والوسيط يناديه على نفس `GAS_URL`. ولحاله: `bot/single/DriveGate.gs` (لمّا يتقاعد القديم).
5. ✅ `bridge.py`: `BOT_VIA=worker` بالبيئة = نفس الأوامر التسعة تروح لـ `<الوسيط>/bot/api`. بدونه = Apps Script مثل هسة.
6. ✅ علم `BOT_IN_WORKER`: مو موجود/مو `1` = الوسيط يحوّل لـ Apps Script مثل قبل. `1` = الوسيط يمسك البوت والطلبات والنشرة الصباحية وتنبيه المدير.
7. ✅ `bot/bot_migrate_to_d1.py export <مجلد>`: يطلّع `requests.sql` و`kv.json` للمراجعة. ما يطبّق شي.
8. ✅ نسخة D1 أسبوعية: الجمعة 3 الصبح بغداد، JSON لـ `99_قديم_ومكرر/نسخ D1` (قائمة جداول ثابتة بدون جلسات ولا مفاتيح). إذا فشلت توصل رسالة لحارث.

## 10. شنو يسوي حارث (خطوة خطوة)
> لحد الخطوة 5 ماكو أي تغيير يشوفه أحد: البوت يبقى بـ Apps Script.

1. **ادمج طلب الدمج.** الوسيط ينشر لحاله، والعلم مطفي فما يتغير شي.
2. **الصق `bot/single/Code.gs` بـ Apps Script (آخر لصقة):** افتح المشروع ← امسح كل اللي بـ Code.gs ← الصق الجديد ← Deploy ← Manage deployments ← ✏️ ← Version: New version ← Deploy. (نفس الرابط ما يتغير.) هذا يضيف باب الدرايف بس، والبوت يبقى نفسه.
3. ✅ (انسوّت 2026-11-04) **وافق بالمحادثة على الـ migration:** «طبّق 005». (أنا أطبّقه على `suhail-live` بس بعد ما تگول.)
4. **وافق على النقل:** «انقل الطلبات». أشغّل `bot_migrate_to_d1.py`، أدزلك الخلاصة (كم طلب وكم مفتوح)، وبعد ما توافق أطبّق `requests.sql` و`kv.json`.
5. **شيل مشغّل النشرة من Apps Script** حتى ما توصل مرتين: Apps Script ← Triggers (⏰) ← `dailyTenderBrief` ← 🗑️ (وإذا اكو مشغّل `cleanTemp` شيله هم، الوسيط صار ينظّف «مؤقت» كل يوم).
6. **فعّل:** «فعّل البوت بالوسيط». أفتح طلب دمج سطر واحد (`"BOT_IN_WORKER": "1"` بـ `wrangler.jsonc`)، وإنت تدمجه.
7. **جرّب كل زر** بالقائمة (القائمة بالبوت نفسها). إذا شي خربان: گلي «رجّع البوت» وأشيل السطر، أو من Cloudflare ← aqsa-bot ← Settings ← Variables خلي `BOT_IN_WORKER` = `0`. يرجع لـ Apps Script فوراً.
8. بعد أسبوع زين: بالجلسة `BOT_VIA=worker` بدل `BOT_URL`، وبعدها نصغّر Apps Script لـ `DriveGate.gs` بس.

**ملاحظات:** الطلبات اللي تنسوّى بعد التفعيل تنكتب بـ D1 بس، مو بالجدول. الرجوع (BOT_IN_WORKER=0) يرجّع البوت القديم بس ما يشوف الطلبات الجديدة اللي بـ D1؛ فإذا رجعنا، أنقلها يدوي. الوصولات تبقى بورقة «الوصولات» بالجدول مثل هسة.
