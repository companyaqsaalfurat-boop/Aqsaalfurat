# سجل مهارات سُهيل الموحّد — الجرد والتصميم (بطاقة SKILLS-REGISTRY)

> 2026-11-11 · وثيقة فقط، ماكو تغيير كود. **راجعها المشرف (Opus) 2026-11-12**: الجرد مقبول؛ RBAC-2 مدموج (#73). المرجع: `docs/SUHAIL_WORLD_CLASS_PLAN_2026-11-11_AR.md` §7.
> المسارات نسبةً لـ `bot/cloudflare/`. أرقام الأسطر من `main` (050577c).

## 0) الخلاصة
- سُهيل اليوم عنده **خمس بوابات** للأفعال، كل وحدة بقائمتها وفحصها: (أ) أدوات المحادثة بالعقل الجديد `suhail-brain/registry.mjs`، (ب) المنفّذ القديم `aqsa-executor/executor.mjs` مع `intents.mjs` ومصفوفة `aqsa-executor/policy.mjs`، (ج) أوامر محلية بالواجهة `suhail-app/src/office-intents.mjs`، (د) أوامر اللابتوب/المصنع `validation.mjs` + قوائم مكررة بـ `worker.js`، (هـ) MCP بـ `worker.js`.
- **فيه جدولين صلاحيات حيين**: `aqsa-integration/policy.mjs` (`can()`) و`aqsa-executor/policy.mjs` (`MATRIX`/`canRequest`)، وفحوص `role` مكتوبة باليد، وبوابة PIN/`PC_KEY` القديمة بـ `worker.js`.
- الأزرار ما إلها منطق خاص: كل زر يدز جملة (`say`) تمر بنفس المحلل. هذا زين، بس الجملة الوحدة ممكن تروح لبوابتين حسب `bridgeToExistingUi` (§1.2).
- التصميم: ملف وصفي واحد `aqsa-integration/skills.mjs` يوصف **الموجود** (مرحلة 1، بدون تغيير سلوك)، واختبار يربط كل قائمة بالسجل؛ بعدين (مرحلة 2، ورا علم) النداءات تمر بدالة حارسة وحدة.

## 1) الجرد

### 1.1 شلون يوصل الطلب
```
زر/صوت ← app.mjs:handle (السطر ~262) ← classifyOfficeCommand (محلي، صفر ذكاء) ─┬─ runLocal (شاشة/صوت)
                                                                              └─ api.turn ← POST /api/aqsa/v1/assistant/turn
service.mjs:47  إذا addons.bridgeToExistingUi والجملة مو بـ CANONICAL_TURNS (service.mjs:10) ← /suhail/turn ← brain/controller ← registry.execute
                غير ذلك ← routes.mjs:60 ← executor.turn ← parseIntent (intents.mjs) ← switch (executor.mjs:37-136)
```

### 1.2 الأفعال (الملف:السطر من `main`)
الاختصارات: **ش**=محادثة/صوت، **ز**=زر (`commands.mjs`)، **M**=MCP، **A**=API مباشر، **B**=بوت/`PC_KEY`. «💲»=يكلف ذكاء، «⚠»=حساس.

| # | الفعل | وين معرّف | ينادى | الفحص الحالي | 💲/⚠ | اختبار |
|---|---|---|---|---|---|---|
| 1 | بحث مناقصات | brain `registry.mjs:47` (`tender_search`)؛ executor `executor.mjs:62` | ش ز | `requireUser` بس (ماكو `can('op.tenders.read')`) | 💲 إذا المحلل احتاج تصنيف ذكاء | brain.test، executor.test |
| 2 | فلتر كهرباء | `registry.mjs:32` (`tender_filter`) | ش | `requireUser` | — | brain.test |
| 3 | تفاصيل/اختيار مناقصة | `registry.mjs:47` (`tender_detail`)؛ `executor.mjs:79` | ش ز | `requireUser` | — | brain/executor |
| 4 | حللها | `registry.mjs:47` (`tender_analysis`)؛ `executor.mjs:80` | ش ز | `requireUser` (ماكو `op.tenders.study`) | 💲 محتمل عبر aqsa-core | brain/executor |
| 5 | احسب الكلفة | `registry.mjs:47` (`cost_calculation`)؛ `executor.mjs:87` | ش ز | `requireUser` | — | brain/executor |
| 6 | الموردين | `executor.mjs:87` (`search_suppliers`) | ش ز | `requireUser` | — | executor.test |
| 7 | بحث مستندات | `executor.mjs:92` (`search_documents`) | ش ز | `requireUser` | — | executor.test |
| 8 | معرفة الشركة | `registry.mjs:98` (`company_knowledge`) | ش | `requireUser` + store بالدور | — | brain.test |
| 9 | ندخل بيها؟ | `executor.mjs:123` (`enter_tender`) | ش ز | `MATRIX` (مصفوفة قديمة)؛ يرجّع توضيح بس، القرار بـ `/office/decide` | — | executor.test |
| 10 | جهّز الحزمة | brain `registry.mjs:65` (`document_draft_request`) **و** `executor.mjs:108` | ش ز(cap) | `can('op.package.build')` + قرار موقّع مرتين | ⚠ مهمة لابتوب | brain/executor/security |
| 11 | كتاب تخويل/تمديد | `executor.mjs:97` (`create_*_draft`) | ش ز | `requireUser` + `canRequest` بـ `MATRIX` إذا يحتاج موافقة؛ **ماكو** `can('op.documents.edit')` | ⚠ مهمة `create_draft` | executor.test |
| 12 | اطبع (بالكلام) | `executor.mjs:130` (`request_print`→`print_document`)؛ وبالواجهة محلياً `app.mjs:285` يرفض | ش ز | `MATRIX.request_print` (owner+director)، **مو** `can('op.print')` | ⚠ طباعة | executor.test |
| 13 | تقرير اللابتوب/الطابعات | brain `registry.mjs:104`؛ `executor.mjs:39` | ش ز(cap) | `can('op.laptop.basic')` | قراءة | brain/executor |
| 14 | وين اللابتوب | `executor.mjs:47` (`get_laptop_status`) | ش ز(cap) | **ماكو فحص** غير تسجيل الدخول (الزر مخفي عن المدير بس) | قراءة | — |
| 15 | فحص اتصال | `executor.mjs:38` (`mock_noop`) | ش | `requireUser` + `AQSA_DEVICE_OPS` | — | executor.test |
| 16 | حالة الطلب | `registry.mjs:58`؛ `executor.mjs:51` | ش ز | صاحب المهمة أو `op.jobs.others` (executor)؛ brain صاحبها بس | — | brain/executor |
| 17 | إشعار | `registry.mjs:113` (`notification_create`) | ش | `can('admin.integrations')` | ⚠ إرسال | brain.test |
| 18 | رجعني/وقف/ملء الشاشة/افحص الصوت/الإشعارات/موعد الغلق/اقراها | `office-intents.mjs:18-42` ← `app.mjs:272-289` | ز ش | محلي (واجهة بس) | — | office-intents.test، local-controls.test |
| 19 | موافقة بالكلام | `executor.mjs:46`، `controller.mjs:137` | ش | يرفض دائماً | — | executor/brain |
| 20 | دراسة وثيقة | `suhail-v2.mjs:156` | A | `canSession('op.tenders.study')` | 💲 Sonnet | document-lane.test |
| 21 | ملاحظة قواعد | `suhail-v2.mjs:139` | A | `canSession('op.tenders.study')` | 💲 | document-lane.test |
| 22 | «ادرسها الليلة» | `suhail-v2.mjs:53` | A ز(شاشة المناقصات) | `canSession('op.tenders.batch')` | 💲 Batch | batch-lane، suhail-batch-wire |
| 23 | اقتراح صياغة | `suhail-v2.mjs:109` | A | **`role in [owner,director]` يدوي** | 💲 | — |
| 24 | مزودي الذكاء | `suhail-v2.mjs:95` | A | `role` يدوي + `admin.ai.compare` | — | — |
| 25 | سقف/كلف الذكاء | `suhail-v2.mjs:127,216`؛ `routes.mjs:78` | A | `admin.ai.budget` | — | budget-caps |
| 26 | سجل المناقصات/النتيجة/الانتهاء | `suhail-v2.mjs:71` | A | `canSession('op.register')` | — | (tender-register) |
| 27 | فحص المنظومة / مراجعة | `suhail-v2.mjs:44`؛ `routes.mjs:87` | A | `admin.health` | — | rbac-matrix |
| 28 | الأرشيف تصفح/طباعة | `archive.mjs:24,111` | A | `op.archive` (+`op.print` للطباعة) | ⚠ `printpath` **بدون** موافقة تلغرام | (archive) |
| 29 | التسعير | `suhail-pricing/api.mjs:78` | A | `can('op.pricing')` | 💲 بحث ويب | (pricing) |
| 30 | الأجهزة/التدقيق | `devices-api.mjs:44-75` | A | `requireCapability` + `requireFreshStepUp` | ⚠ | aqsa-trusted-devices، aqsa-step-up |
| 31 | الأدلة (ingest/approve/ask) | `evidence-api.mjs:48,54` | A | `op.knowledge.approve` / `op.tenders.read` | 💲 ask | (evidence) |
| 32 | أوامر اللابتوب (39 أمر) | `validation.mjs:44` `LAPTOP_COMMANDS`؛ الحساس `:38`؛ تكرار بـ `worker.js:127` `PC_OPS` و`:130` `APPROVE_OPS` و`OFFICE_CMDS:105` | B، `/office/pc` و`/office/cmd` (PIN)، تلغرام | `PC_KEY` أو `pinGate`+`laptopDenied`؛ **ماكو `can()`**؛ الحساس ← موافقة تلغرام (`queueLaptopCommand` `aqsa-integration/worker.mjs:144`) | ⚠ | worker.test، security.test |
| 33 | أوامر المصنع (15) | `validation.mjs:65` `FACTORY_COMMANDS`؛ الحساس `:78`؛ تكرار `worker.js:141-149` | B (`fx`) | `PC_KEY`؛ الحساس تلغرام | ⚠ | worker.test |
| 34 | MCP `nexus_*` (3 أدوات قراءة) | `worker.js:1593` | M `/mcp` | رمز `MCP_READ_TOKEN` + origin؛ ماكو هوية/دور | — | worker.test |
| 35 | MCP `suhail_health` | `worker.js:1607` | M `/mcp/claude-r0` | `SUHAIL_CLAUDE_R0_ENABLED` + `MCP_R0_TOKEN` | — | agent1-r0-r1… |
| 36 | صفحات `/hq` | `commands.mjs:61` `APP_PAGES` | ز (رابط) | `owner:true` بالواجهة بس | — | commands.test |

## 2) الفجوات
1. **نفس الفعل بأكثر من مكان وبفحوص مختلفة**
   - «جهّز الحزمة» بالعقل وبالمنفّذ (كلاهما `op.package.build` + القرار، بس الكود مكرر؛ أي تعديل لازم ينعمل مرتين).
   - البحث/التفاصيل/التحليل/الكلفة/حالة الطلب: نسختين (brain/executor). حالة الطلب بالعقل لصاحبها بس، وبالمنفّذ تقبل `op.jobs.others`.
   - المحللين: `intents.mjs:parseIntent` و`interpret.mjs` (يلف عليه) و`office-intents.mjs` بالواجهة، وقائمة `NEEDS_SELECTION` بـ `app.mjs`؛ وثلاث قوائم «مسموح للذكاء»: `READONLY_AI_INTENTS`، `LLM_ALLOWED_INTENTS`، `CANONICAL_TURNS`.
   - الأوامر الحساسة للابتوب: `LAPTOP_SENSITIVE` (`validation.mjs:38`) و`APPROVE_OPS` (`worker.js:130`)، والمصنع `FACTORY_SENSITIVE` و`FACTORY_APPROVE`، و`FACTORY_FILE_OPS` معرّفة مرتين. اليوم متطابقات، بس ماكو اختبار يمنع تباعدهن.
2. **جدولين صلاحيات**: `aqsa-executor/policy.mjs` `MATRIX` (يسمح `staff` بـ `requireUser`) ضد `policy.mjs` (`owner`/`director` بس). `enter_tender` و`request_print` و`create_*_draft` يمرون بـ `MATRIX` مو `can()`.
3. **أفعال بلا `can()`**: البحث/التفاصيل/التحليل/الكلفة/الموردين/المستندات (`requireUser` بس)، `get_laptop_status` (المدير يگدر يسأل «وين اللابتوب» بالكلام رغم إخفاء الزر)، `create_*_draft` (ماكو `op.documents.edit`)، `wording/suggest` و`ai/providers` (فحص `role` يدوي)، كل أوامر اللابتوب/المصنع (مفتاح `PC_KEY` أو PIN، مو هوية)، و MCP (رمز مشترك بلا هوية).
4. **حساس بلا تأكيد**: `printpath` من الأرشيف (`archive.mjs:111`) و`print`/`printfile` من `PC_KEY` يطبعن **بدون** موافقة تلغرام (مو بـ `LAPTOP_SENSITIVE`)، وهذا يخالف قاعدة «لا تطبع إلا المدير يدوس اطبعه» إذا انطلبت من الجلسة. `requireFreshStepUp` مستعمل بالأجهزة بس؛ الطباعة وبناء الحزمة ما يطلبونه.
5. **بلا اختبار**: `get_laptop_status` صلاحياً، `wording/suggest`، `ai/providers`، تطابق القوائم المكررة، وماكو اختبار يتأكد كل زر بـ `commands.mjs` يوصل لفعل إله فحص بالخادم (`commands.test` يتأكد الجملة مفهومة بس).

## 3) التصميم

### 3.1 الملف: `aqsa-integration/skills.mjs` (وصفي، بدون منطق تنفيذ)
```js
export const SKILLS = Object.freeze({
  'tender.search': {
    version: 1,
    title: 'بحث المناقصات',
    input:  {governorate:'gov?', sector:'electricity?', query:'text(200)?'},   // نفس مخطط validation المصغّر
    output: {items:'tender[]≤20', total:'int', page:'int'},
    capability: 'op.tenders.read',
    stepUp: false,            // requireFreshStepUp
    confirm: null,            // null | 'telegram' | 'decision' | 'pin'
    cost: 'none',             // none | ai_budget | web_search
    effect: 'read',           // read | draft | device | print | send | admin
    limits: {perMinute: null, maxItems: 20},
    entry: {chat:'tender_search', executor:'search_tenders', button:['اعرض المناقصات','مناقصات كركوك'], api:null, mcp:null},
    tests: ['suhail-brain/test/brain.test.mjs', 'aqsa-executor/test/executor.test.mjs'],
    today: {check:'requireUser', note:'ماكو can() بعد'}   // مرحلة 1: يوصف الواقع
  },
  'laptop.command': {
    version: 1, input: 'LAPTOP_COMMANDS[op]', capability: 'op.laptop.basic',
    sensitive: {ops: 'LAPTOP_SENSITIVE', capability: 'admin.laptop.sensitive', confirm: 'telegram'},
    effect: 'device', entry: {bridge:'/pc', site:'/office/pc', telegram:'pcpr:'}, ...
  },
  ...
});
```
- **المفتاح** `domain.verb` (ثابت؛ الإصدار يزيد إذا تغيّر المخطط أو الفحص).
- `today` حقل مؤقت للمرحلة 1: يسجّل الفحص الفعلي حتى الاختبار يكشف الفرق بين «المطلوب» و«الموجود» بدون ما يغيّر شي.
- القوائم الموجودة (`LAPTOP_COMMANDS`، `TOOL_NAMES`، `CANONICAL_TURNS`...) **تبقى مصدر المخطط**؛ السجل يشير إلها، ما ينسخها.

### 3.2 الحارس الواحد (مرحلة 2)
```js
export async function guard(skillId, identity, env, {confirmed}={}) {
  const s = SKILLS[skillId];  if (!s) throw new ApiError('SKILL_UNKNOWN', 403);   // fail closed
  requireCapability(identity, s.capability, env);
  if (s.stepUp) requireFreshStepUp(identity, env);
  if (s.confirm && confirmed !== s.confirm) throw new ApiError('CONFIRMATION_REQUIRED', 409);
  return s;
}
```
- **المحادثة**: `registry.execute(tool)` يسوي `guard(skillFor.chat[tool])` أول سطر، ويبقى منطقه الخاص (قرار موقّع، ربط) بعده.
- **المنفّذ**: `executor.turn` نفس الشي على `intent`؛ و`MATRIX` يصير مشتق من السجل (أو يتشال بعد RBAC-2).
- **الأزرار**: `commandGroups` تاخذ `cap` من السجل عبر جملة الزر (ماكو `owner:true` يدوي)؛ الخادم يبقى الحَكَم.
- **MCP**: `tools/list` يتولّد من مهارات `entry.mcp` و`effect:'read'` بس؛ `tools/call` يمر بـ `guard` بهوية MCP ثابتة (دور محدود يتعرّف بـ `policy.mjs`، مو `owner`).
- **اللابتوب/المصنع**: `queueLaptopCommand` يسأل السجل: حساس؟ ← `confirm:'telegram'` (نفس اليوم). الطباعة تاخذ `confirm` حسب قرار حارث (سؤال 2).
- **الكلفة**: مهارة `cost:'ai_budget'` لازم تمر بالـ budgeted provider؛ اختبار يتأكد ماكو مهارة مكلفة بلا سقف.

### 3.3 شلون نضيف مهارة
1. سطر بـ `SKILLS` (مفتاح، capability موجودة بـ `CAPABILITIES`، effect، confirm، cost، tests).
2. مخطط المدخلات بـ `validation.mjs` إذا تنفّذ على جهاز.
3. نقطة الدخول (`entry.chat` أو زر أو API) تنادي `guard`.
4. اختبار السجل يفشل لحاله إذا نسيت أي خطوة (§4).

## 4) مراحل التنفيذ

### مرحلة 1 — سجل وصفي + اختبار تغطية (ماكو تغيير تشغيل، فماكو علم)
- **ملفات**: `aqsa-integration/skills.mjs` جديد (ما يستورده أي مسار تشغيل)، `tests/skills-registry.test.mjs` جديد.
- **الاختبار يتأكد**:
  1. كل اسم بـ `TOOL_NAMES`، وكل intent بـ `parseIntent`/`CANONICAL_TURNS`/`LLM_ALLOWED_INTENTS`، وكل مفتاح بـ `LAPTOP_COMMANDS`/`FACTORY_COMMANDS`، وكل أداة MCP (تُستخرج بـ regex من `worker.js` المصدر، مو `single/`)، وكل مسار بـ `suhail-v2.mjs` إله مهارة.
  2. كل جملة `say` بـ `commands.mjs` تنحل (محلي أو `parseIntent`) لمهارة بالسجل.
  3. كل مهارة `capability` موجودة بـ `CAPABILITIES`؛ و`today.check` مو فارغ (ممنوع «ماكو» إلا بقائمة استثناء معلنة بالاختبار، تبدأ بالفجوات §2 وتصغر).
  4. `LAPTOP_SENSITIVE ≡ keys(APPROVE_OPS)` و`FACTORY_SENSITIVE ≡ keys(FACTORY_APPROVE)` و`FACTORY_FILE_OPS` متطابقة.
  5. كل `effect:'print'|'send'|'device'` إلها `confirm` أو بقائمة استثناء معلنة.
- **مخاطر**: قراءة `worker.js` بالـ regex هشة ← نصدّر `MCP_TOOLS`/`APPROVE_OPS` لاحقاً (تغيير بسيط ببطاقة منفصلة). السجل ممكن يتقادم ← الاختبار هو اللي يمنعه.
- **التحقق**: `npm run check` EXIT 0، خط الأساس +1 ملف اختبار.

### مرحلة 2 — النداءات تمر بالسجل (ورا `SUHAIL_SKILLS_GUARD=1`، مطفي)
- **ملفات**: `skills.mjs` (`guard`)، `suhail-brain/registry.mjs`، `aqsa-executor/executor.mjs`، `aqsa-integration/archive.mjs`، `suhail-v2.mjs` (`wording/suggest`، `ai/providers`)، `aqsa-integration/worker.mjs` (`queueLaptopCommand`)، `suhail-app/src/commands.mjs` (cap من السجل)، `worker.js` (MCP، بعد بطاقة تصدير).
- العلم مطفي = نفس السلوك حرفياً (الحارس يرجع بدون فحص). مفعّل = يطبق `can()` بدل `MATRIX` و`role` اليدوي.
- **اختبارات**: مصفوفة (دور × مهارة × علم) تقارن مع `LEGACY_POLICY` (علم مطفي = لا فرق)، واختبار إن `get_laptop_status` يرفض المدير مع العلم، و`printpath` يطلب تأكيد إذا حارث قرر، وMCP ما يشوف غير مهارات القراءة.
- **مخاطر**: تغيير صلاحية المدير بدون قصد (الحل: اختبار المقارنة ويه `LEGACY_POLICY`)؛ تأكيد الطباعة ممكن يعطّل طباعة الأرشيف لحارث ← يكون `confirm` بموافقة حارث بس؛ RBAC-2 اندمج (#73)، فالمرحلة 2 تبني فوگه مباشرة.
- **ما ينلمس**: بوابة `PC_KEY` للجلسة (تبقى، بس تنوصف بالسجل كهوية `owner` آلية)، وأي هجرة D1 (ماكو حاجة).

## 5) أسئلة لحارث
1. الطباعة من الأرشيف أو من الجلسة (`printpath`/`print`) هسة تطبع بدون موافقة. تريدها تحتاج «✅» بالتلغرام مثل التنصيب، لو تبقى؟
2. «وين اللابتوب» المدير يگدر يسأله بالكلام حتى لو الزر مخفي. نخليه يشوف متصل لو لا (قراءة بس)، لو لك بس؟
3. كتاب التخويل والتمديد: المدير يگدر يطلب مسودتهم. تبقى هيج، لو تصير لك بس لحد ما تفعّل RBAC-2؟
4. MCP لـ Claude بالموبايل: يشوف قراءة بس (مناقصات، حالة) لو تريد يطلب أشياء تحتاج موافقتك؟
5. نبدي المرحلة 1 (سجل + اختبار، ماكو تغيير تشغيل) هسة؟ (RBAC-2 اندمج بـ #73، فماكو شي ننتظره.)
