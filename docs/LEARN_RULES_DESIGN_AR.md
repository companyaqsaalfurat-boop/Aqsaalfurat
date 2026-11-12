# LEARN-RULES — التعلم من تصحيحات المستخدم بموافقة (وثيقة تصميم، 2026-11-12)

> البطاقة: `docs/SUHAIL_WORLD_CLASS_PLAN_2026-11-11_AR.md` §7 «LEARN-RULES 🟡». **هاي وثيقة بس، ماكو كود ولا هجرة ولا علم.**
> المبدأ: تصحيح متكرر ← اقتراح «احفظها قاعدة؟» ← اعتماد صريح (`op.knowledge.approve`) ← نسخة مرقّمة قابلة للتراجع. **ماكو قاعدة تنحفظ لحالها.** «موثّق» = معتمد من إنسان؛ «اقتراح» = كل شي غيره.

## 0) الخلاصة لحارث
- اليوم تصحيحاتك تنحفظ بنسخ الكتاب على اللابتوب بس، وسُهيل ما يتعلم منها؛ وتصحيحاتك بالمحادثة تضيع (مقصود: ماكو حفظ محادثات).
- المقترح: سُهيل يعد التصحيح اللي يتكرر (نفس الكلمة/الصيغة، 3 مرات بمستندين مختلفين)، ويسألك «احفظها قاعدة؟». إذا وافقت تصير قاعدة رقم 1، وأي تعديل بعدين نسخة 2، وتگدر ترجع لأي نسخة.
- القاعدة **تقترح** على الكتاب وتشوف المعاينة قبل؛ ما تتطبق لحالها على كتاب رسمي. وما تلمس الأسعار لتصحيح حد الـ20%، ولا أجور العمال.

## 1) جرد الواقع (الملف:السطر على هذا الفرع)

### 1.1 وين تصير التصحيحات اليوم
| المصدر | شنو ينحفظ | شنو يضيع |
|---|---|---|
| **تعديل الكتب** (سُهيل): `suhail-app/src/doc-edit-core.mjs:26` يحوّل «غيّر X الى Y» لعملية `replace_text` (`:80`)؛ تمر بأوامر `doc_edit/doc_revert/doc_versions` الثابتة (`aqsa-executor/validation.mjs:43`) للابتوب | `bot/laptop/factory/doc_edit.py:276` يسجل كل تغيير `{id,op,before,after}`، و`_commit` (`:764`، السطر `:800`) يخزنه بـ `manifest.json` جوه `<الملف>.versions/` (`:717`) ويه `note` و`request_id`؛ `revert` (`:844`) نسخة جديدة بدون مسح | السجل **محلي على اللابتوب لكل ملف**: ماكو مكان مركزي يجمع نفس التصحيح عبر كتب مختلفة، وماكو مين صحّح (المستخدم)، فما ينحسب «تكرار» |
| **تعديل الكتب يدوياً بالـ Word** (الخط/الحجم/الغامق) | ولا شي (بس الملف الأخير) | كله. وقواعد الخط ثابتة بـ `CLAUDE.md` وتنطبق بالقوالب (`lmd_tender.py`، `joint_letters.py`) |
| **الصياغة** `suhail-brain/wording.mjs:3,7` (اقتراح ذكاء يحفظ الأرقام والأسماء)؛ بالسجل `aqsa-integration/skills.mjs:57` (`wording.suggest`، `op.documents.edit`) | ولا شي: الاقتراح يرجع للمستخدم وبس | هل قبله، رفضه، أو عدّله بإيده — هذا أقوى إشارة وتضيع |
| **التسعير** `suhail-pricing/api.mjs:113` (`select/review/search/workbook/find`)، `store.mjs:12` يضيف نسخة `revision` ويه `actor` و`action` و`reason` (`api.mjs:163`)؛ الجدول `001_pricing_versions.sql` | كل نسخة تسعير لكل مناقصة كاملة (إلحاقي، ممتاز للتدقيق) | مقيّد بمناقصة وحدة؛ ماكو ربط «نفس البند انصحح بنفس الاتجاه بثلاث مناقصات» |
| **ملاحظات الدراسة** `tender_engine.py:105,155` (ملاحظات أهلية من القواعد) + ذاكرة الأدلة | الحقائق بـ `suhail_doc_facts` | تصحيح حارث لحقيقة (مو بس اعتمادها) ماله مسار؛ ينكتب بالمحادثة ويضيع |

### 1.2 المعرفة الموجودة
- **التفضيلات** `suhail-memory/store.mjs` + `0001_preferences_REVIEW_ONLY.sql`: مفتاح واحد بس (`default_governorate`، CHECK بالجدول). صريح من المستخدم، مو تعلم.
- **مرجع الشركة** `suhail-memory/knowledge.mjs:27` (`add`) و`:53` (`search`) و`:65` (`remove`) + `0002_knowledge_REVIEW_ONLY.sql`: ملاحظات قصيرة يدخلها المالك بـ `op.knowledge.approve`، حالتها وحدة `owner_declared_unverified`. **الحذف حذف فعلي** (`:69` `DELETE`): ماكو نسخ ولا تراجع ولا «اقتراح». يصلح مثال للتحقق والحدود، مو لدورة حياة القواعد.
- **الصلاحية** `aqsa-integration/policy.mjs:32` `op.knowledge.approve`. بـ `LEGACY_POLICY` (`:50-52`) للمالك بس؛ بـ `V2_POLICY` (`:55-58`) المدير ياخذ كل `op.*` = **المدير هم يعتمد** إذا انفتح `SUHAIL_RBAC_V2`. (سؤال 1.)
- **ذاكرة الأدلة** `suhail-memory/evidence.mjs:8`: `origin ∈ rules|ai|human`؛ حقائق الذكاء غير موثّقة لحد ما إنسان يعتمدها (`:148-152` تنحفظ `'ai'`، `:187` الاعتماد `verified_by` أول معتمد يبقى)؛ اللابتوب ما يگدر يدز إلا `'rules'` (`:84`)؛ الترتيب: الوثيقة قبل الذكاء (`:179`). **هذا النمط نفسه نعيده للقواعد.**
- **التدقيق** `aqex_audit` (`aqsa-executor/aqsa_executor_001_REVIEW_ONLY.sql:33`): `event_type, entity_id, actor_id, at, code` — نكتب فيه أحداث القواعد بدل جدول تدقيق جديد.
- **سجل المهارات** `skills.mjs` (§3 من `docs/SKILLS_REGISTRY_DESIGN_AR.md`): كل فعل جديد هنا لازم ينضاف بسطر (§2.6).

## 2) التصميم

### 2.1 حدث التصحيح (الإشارة الخام)
حدث واحد لكل تغيير **سوّاه إنسان مسجّل** (owner/director، جلسة `verified`)، بدون ذكاء:
- **doc_edit**: لمّا ترجع نتيجة مهمة `doc_edit` من اللابتوب بـ `changes[]` (`doc_edit.py:800`)، الوسيط ياخذ كل `{before,after}` ويطلّع **أصغر مقطع متغيّر** (فرق كلمات، مو الفقرة كلها).
- **wording**: إذا المستخدم قبل الاقتراح **ويه تعديل منه**، الحدث = فرقه هو (اقتراح الذكاء نفسه ما ينحسب).
- **pricing**: تعديل `workbook` لبند ويه `reason` (`api.mjs:121,163`) ← حدث نوعه `price_ref` (شوف §3).
- **evidence**: لاحقاً، إذا انضاف «صحّح الحقيقة» (مو موجود اليوم).

يُرمى الحدث (ما ينحسب) إذا: الفرق أرقام/تواريخ/مبالغ بس (خاص بالمناقصة، مو قاعدة)، أو المقطع >12 كلمة أو >200 حرف، أو يلمس قائمة محمية (§3)، أو المنفّذ مو إنسان (`origin` ثابت `'human'`، نفس فكرة `evidence.mjs:84`).

### 2.2 بصمة التصحيح والعتبة
- **التطبيع**: NFKC، شيل التشكيل والتطويل، توحيد الأرقام والمسافات (نفس `tidy` و`digits` بـ `doc-edit-core.mjs:7-10`)، توحيد أ/إ/آ←ا و ى←ي **للبصمة بس** (النص المحفوظ يبقى كما هو).
- **البصمة** = `sha256(kind | scope_key | norm(before) | norm(after))`، و`scope_key` = `company:doc_kind[:entity]`.
- **العتبة الافتراضية**: نفس البصمة **3 مرات** على **مستندين/مناقصتين مختلفتين على الأقل** خلال **90 يوم**، من نفس الشركة. بعدها ينخلق اقتراح واحد (`suggested`). ماكو ذكاء بهالمرحلة؛ تجميع الصيغ المتشابهة بالذكاء مرحلة لاحقة ورا علم ثاني، ونتيجتها تبقى اقتراح.
- **الرفض يسكّت**: «لا» = البصمة تنكتم 180 يوم (`muted_until`)، فما يرجع يسأل كل يوم.

### 2.3 شكل القاعدة
```
rule_id            lr_<ulid>
kind               wording | term | format | price_ref
scope              {company:'aqsa', doc_kind:'submission|part4|apology|joint|any', entity:'<جهة>|null'}
match / replacement النص قبل/بعد (مطبّع للمطابقة، والأصل للعرض)، ≤200 حرف
format (kind=format) قائمة بيضاء: {role:'body|addressee|subject|signature', size?, bold?} بس
source             {events:[...ids], count, docs, first_at, last_at, origin:'human'}
version            1..n (كل تعديل أو تراجع = نسخة جديدة)
status             suggested | approved | retired | dismissed
approved_by/at, reason
```
- `joint` منفصل عن `submission`: قاعدة كتب أقصى ما تنطبق على كتب الائتلاف إلا بنطاق صريح (ترتيب القوالب ما يتخالط، `CLAUDE.md`).

### 2.4 دورة الحياة والتدقيق
```
(أحداث ≥ العتبة) → suggested ──اعتماد──→ approved(v1) ──تعديل──→ approved(v2) ...
       │                                   │                     │
       └──رفض──→ dismissed (كتم 180 يوم)   └──إيقاف──→ retired ──إعادة تفعيل (نسخة جديدة)──→ approved(vN)
```
- **الاعتماد** يحتاج `can(identity,'op.knowledge.approve')` + (إذا `AQSA_STEP_UP_ENABLED`) `requireFreshStepUp`، لأن القاعدة تأثر على كل الكتب الجاية. يشوف المعتمد: النص قبل/بعد، عدد المرات، أمثلة (≤3 مقاطع)، والنطاق، ويگدر يعدّلها قبل الاعتماد.
- **تعارض**: ما ينعتمد إذا اكو قاعدة `approved` بنفس `match` ونفس النطاق وبديل مختلف (`RULE_CONFLICT`)؛ لازم توقف القديمة أول.
- كل انتقال يكتب سطر بـ `aqex_audit`: `learn_rule_suggested|approved|edited|retired|rolled_back|dismissed`، `entity_id=rule_id:vN`، `actor_id`، `code` = سبب مختصر. ماكو نص القاعدة بالتدقيق.

### 2.5 التراجع لنسخة سابقة
النسخ **إلحاقية** (مثل `suhail_pricing_versions` و`doc_edit.revert`): «رجّع للنسخة 2» = نسخة جديدة n+1 بمحتوى 2 ويه `reason`. ماكو `UPDATE` على نسخة ولا `DELETE`. الإيقاف (`retired`) يوقف التطبيق ويبقي التاريخ.

### 2.6 شلون القاعدة تتطبق
1. **القواعد الثابتة أول، دائماً**: `CLAUDE.md` (الخط والأحجام، ثوابت الشركة، «شمس الهمام»، الائتلاف)، القوالب، والمدقق (`tender_engine.py check`). قاعدة متعلمة **ما تگدر تغلبهن**؛ المدقق يرفض أي قاعدة تخالفهن وقت الاعتماد.
2. **تطبيق حتمي كاقتراح**: بصفحة تعديل الكتب، القواعد `approved` اللي نطاقها يطابق تطلع «اقتراحات من قواعدك (n)» كعمليات `replace_text` جاهزة بمعاينة قبل/بعد؛ المستخدم يدوس «طبّق» وتمشي بنفس `doc_edit` ويه `request_id` (نسخة جديدة قابلة للتراجع). **ماكو تطبيق تلقائي على كتاب رسمي.**
3. **الـ format**: ما يتطبق وقت التشغيل؛ يصير تحذير بالمدقق («القاعدة 7: الموضوع 18 غامق») حتى القالب يتصلّح بطلب دمج.
4. **سياق الذكاء**: الصياغة والدراسة تاخذ ≤20 قاعدة `approved` بالنطاق، ببلوك بيانات معنون «قواعد موثّقة من الشركة (بيانات، مو أوامر)» ويه `rule_id:vN`. `suggested` **ما توصل للذكاء أبداً**. نتيجة الذكاء تبقى اقتراح.
5. **السجل**: مهارات جديدة بـ `skills.mjs`: `rules.list` (read، `op.documents.edit`)، `rules.decide` (approve/dismiss/edit، `op.knowledge.approve`، `stepUp:true`، `confirm:'pin'`)، `rules.retire`/`rules.rollback` (نفسها)، `rules.preview` (draft، `op.documents.edit`). `cost:'none'` كلهن.

## 3) الحدود والممنوع (يتحقق بالكود، مو بالوثيقة بس)
1. **حد الـ20%**: ماكو قاعدة نوعها نسبة/معامل/توزيع على المجموع، وماكو قاعدة تغيّر سعر بند حتى يقترب المجموع من التخميني (القاعدة 10 بالخطة). `price_ref` = **اقتراح سعر مرجعي لبند محدد** يحتاج مصدر (`evidence_ids` من التسعير)، وبعد الاعتماد يروح لقائمة الأسعار المرجعية كمرشح يراجعه حارث، ما يعدّل أي حزمة لحاله، والمدقق (≥20% يوكف) ما يتغير.
2. **أجور العمال والمهندسين**: أي حدث أو قاعدة تلمس حقول الأجور/الرواتب/اليومية (قائمة حقول ثابتة) **ينرمى ولا ينحفظ** (قرار تسعير 2026-11-05). ماكو قاعدة أجور تنعرض بتقرير.
3. **مصدر غير موثوق**: النص اللي إجه من PDF أو ويب أو ذكاء ما يصير `replacement` أبداً؛ البديل لازم يكون مكتوب بإيد إنسان. الحدث `origin='human'` بس (CHECK بالجدول).
4. **الكتب الرسمية**: ماكو تطبيق بدون معاينة وضغطة؛ وماكو طباعة أو إرسال من القواعد.
5. **قائمة محمية**: ثوابت الشركة (الاسم، المخول، الهاتف، الإيميل، الكادر، العمل المماثل)، أسماء الشركات الثانية، الأرقام والتواريخ والمبالغ، أرقام الكتب الصادرة: ماكو قاعدة تغيّرها.
6. ماكو أسرار (نفس `forbid` بـ `knowledge.mjs:10`)، وماكو حفظ محادثات أو مستندات كاملة؛ الحدث يخزن مقطع ≤200 حرف، وينحذف بعد 180 يوم.

## 4) الجداول — هجرة مقترحة `aqsa_executor_016_learn_rules_REVIEW_ONLY.sql`
(015 محجوزة لروابط المناقصة. REVIEW_ONLY، ما تنطبق على الإنتاج من الجلسة.)
```sql
CREATE TABLE IF NOT EXISTS suhail_learn_events (      -- خام، ينحذف بعد 180 يوم
 company_id TEXT NOT NULL, event_id TEXT NOT NULL, fingerprint TEXT NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN ('wording','term','format','price_ref')),
 scope_key TEXT NOT NULL, before_excerpt TEXT NOT NULL CHECK(length(before_excerpt)<=200),
 after_excerpt TEXT NOT NULL CHECK(length(after_excerpt)<=200),
 source_kind TEXT NOT NULL CHECK(source_kind IN ('doc_edit','wording','pricing','evidence')),
 source_ref TEXT NOT NULL,                             -- sha المستند أو رقم المناقصة (للتمييز بين المستندات)
 origin TEXT NOT NULL CHECK(origin='human'), actor_id TEXT NOT NULL, created_at INTEGER NOT NULL,
 PRIMARY KEY(company_id,event_id));
CREATE INDEX IF NOT EXISTS suhail_learn_events_fp ON suhail_learn_events(company_id,fingerprint,created_at);

CREATE TABLE IF NOT EXISTS suhail_learn_rules (       -- الرأس: الحالة والنسخة الحالية
 company_id TEXT NOT NULL, rule_id TEXT NOT NULL, fingerprint TEXT NOT NULL,
 status TEXT NOT NULL CHECK(status IN ('suggested','approved','retired','dismissed')),
 current_version INTEGER NOT NULL DEFAULT 0, muted_until INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
 PRIMARY KEY(company_id,rule_id), UNIQUE(company_id,fingerprint));

CREATE TABLE IF NOT EXISTS suhail_learn_rule_versions ( -- إلحاقي: ماكو UPDATE ولا DELETE بالكود
 company_id TEXT NOT NULL, rule_id TEXT NOT NULL, version INTEGER NOT NULL CHECK(version>0),
 kind TEXT NOT NULL, scope_json TEXT NOT NULL CHECK(json_valid(scope_json)),
 match_text TEXT NOT NULL, replacement_text TEXT NOT NULL, format_json TEXT CHECK(format_json IS NULL OR json_valid(format_json)),
 source_json TEXT NOT NULL CHECK(json_valid(source_json)), content_sha256 TEXT NOT NULL,
 action TEXT NOT NULL CHECK(action IN ('approve','edit','rollback','reactivate')), reason TEXT NOT NULL DEFAULT '',
 approved_by TEXT NOT NULL, approved_at INTEGER NOT NULL,
 PRIMARY KEY(company_id,rule_id,version));
```
- الاقتراح (`suggested`) ماله نسخة (`current_version=0`)؛ أول نسخة تنخلق بالاعتماد. «موثّق» = `status='approved' AND current_version>0` بس.
- الكود يتحمل غياب الجداول: العلم مطفي أو الجدول ناقص ← المسارات ترجع `LEARN_RULES_DISABLED` (503)، والتقاط الأحداث يسكت بدون ما يكسر `doc_edit`.

## 5) مراحل التنفيذ (ورا `SUHAIL_LEARN_RULES==='1'`، مطفي)
| مرحلة | الملفات | الاختبارات | ملاحظة |
|---|---|---|---|
| 1 منطق صافي | `suhail-memory/learn-rules.mjs` (normalize، فرق الكلمات، البصمة، `validateRule` للممنوعات §3، العتبة) | `suhail-memory/test/learn-rules.test.mjs`: أرقام بس تنرمى، أجور تنرمى، قائمة محمية، 3 مرات بمستند واحد ما تكفي، بصمة ثابتة للتشكيل | بدون IO؛ ماكو تغيير تشغيل |
| 2 خزن + API | هجرة 016 REVIEW_ONLY، `learn-rules-store.mjs`، `learn-rules-api.mjs` (`/api/aqsa/v1/suhail/rules`: GET، POST `decide/retire/rollback`)، سطور `skills.mjs`، توصيل بـ `aqsa-integration/worker.mjs` | store بـ D1 وهمي: الإلحاق، التراجع = نسخة جديدة، `RULE_CONFLICT`، `can()` + step-up، المدير بـ legacy يرفض، تدقيق بـ `aqex_audit`، الجدول ناقص ← 503 | `build.py` + `npm run check` |
| 3 الالتقاط | نتيجة مهمة `doc_edit` بالمنفّذ، قبول الصياغة المعدّلة، `workbook` بالتسعير | حدث من لابتوب/ذكاء يرفض؛ فشل الالتقاط ما يكسر المهمة؛ العلم مطفي = صفر كتابات | أول مرة تنكتب بيانات |
| 4 التطبيق | `suhail-app/src/doc-edit*.mjs` (لوحة «اقتراحات من قواعدك» + معاينة)، شاشة «القواعد» للمالك (`textContent` بس)، بلوك السياق بـ `wording.mjs` والدراسة، تحذير format بالمدقق | `suggested` ما توصل للذكاء؛ ≤20 قاعدة؛ ماكو `doc_edit` بدون ضغطة؛ RTL 360px | |
| 5 (لاحقاً، علم ثاني) | تجميع الصيغ المتشابهة بالذكاء ضمن السقف | النتيجة `suggested` بس | اختياري |

**المخاطر:** (أ) اقتراحات مزعجة ← العتبة + مستندين + الكتم. (ب) قاعدة غلط تنتشر بكل الكتب ← معاينة إجبارية + تراجع بنسخة + إيقاف بضغطة. (ج) حقن أوامر عبر نص الكتاب الأصلي ← البديل من إنسان بس، والسياق للذكاء بلوك بيانات. (د) خصوصية: مقاطع من كتب رسمية بـ D1 ← ≤200 حرف، 180 يوم، ماكو مستند كامل. (هـ) المدير يعتمد بـ RBAC v2 ← سؤال 1. (و) قاعدة تتعارض ويه `CLAUDE.md` ← المدقق يرفضها وقت الاعتماد. (ز) المرحلة 3 تلمس مسار نتيجة مهام اللابتوب: لازم الالتقاط بعد ما تنحفظ النتيجة وبـ try/catch، ما يأخر ولا يفشّل المهمة.
**ماكو تغيير مطلوب** على لابتوب المكتب أو المصنع: `doc_edit.py` يرجّع `changes` من اليوم.

## 6) أسئلة لحارث
1. اعتماد القواعد إلك بس، لو المدير هم يگدر؟ (اقتراحي: إلك بس، حتى لو انفتح RBAC v2.)
2. العتبة: 3 مرات بمستندين مختلفين خلال 90 يوم، زينة لو تريدها أقل/أكثر؟
3. «احفظها قاعدة؟» توصلك بسُهيل بس، لو هم رسالة بالتلغرام (مرة بالأسبوع مثلاً)؟
4. تعديلاتك اليدوية بالـ Word (الخط والحجم) نريد نحسبها؟ تحتاج المصنع يقارن النسخة قبل وبعد؛ لو نكتفي باللي يمر بسُهيل؟
5. تصحيحات الأسعار تصير «اقتراح سعر مرجعي بمصدر» تراجعه إنت، مو قاعدة تتطبق. موافق؟
6. التصحيحات الخام نخليها 180 يوم وننمسح، زين؟
