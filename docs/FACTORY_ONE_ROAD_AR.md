# المصنع: طريق واحد (بطاقة G، 2026-11-04)

**المدخل الوحيد:** `bot/laptop/factory/tender_engine.py`. أي دراسة أو بناء أو تدقيق يمر منه.

| الأمر | شنو يسوي |
|---|---|
| `study وثائق.pdf` | دراسة أولية (LMD أو وصفة موافق عليها) |
| `requirements وثائق.pdf [ملحقات]` | بنود الوثيقة المحتملة + وثائق الجزء الثالث المطلوبة (مراجعة بشرية بس) |
| `build ...` | حزمة LMD (مسودة، أو `--official` بقرار المدير) |
| `part4 cfg.json --recipe part4_contracting` | وصفة «الجزء الرابع» للمقاولات (الخطوة 2) |
| `check <مجلد الحزمة>` | المدقق قبل أي إرسال للمدير (الخطوة 3) |

## الجزء الرابع (الخطوة 2)
`python tender_engine.py part4 cfg.json --out مجلد` (مثال cfg: `tests/fixtures/part4_marmar_3_2026.json`).
- المفاتيح الإجبارية: `tender_number`، `entity`، `project`، `date`، `validity_days`، `validity_source` (لازم يذكر «ورقة البيانات»)، `items`.
- اختياري: `invitation_ref`، `validity_until`، `liquidity`، `blank_prices` (الأسعار تتعبى بالإيد مثل المرمر).
- الثوابت (الاسم، المدير المفوض، info@، الكادر، «لسنا جهة حكومية»، «لا يوجد – شركة منفردة») من `engine/recipes/part4_contracting.json`.
- المعدات والعمل المماثل يبقون للإيد.
- فحص: إعادة بناء المرمر 3/2026 تطلع مطابقة لنسخة الدرايف بالمحتوى؛ الفروقات المقصودة بس الإيميل (info@) والمنصب (المدير المفوض) ومؤهل المعاون حسب CLAUDE.md.

## المدقق (الخطوة 3 و4)
`python tender_engine.py check <مجلد الحزمة> [--expect توقعات.json] [--data مجلد_المصنع]` — غلط = خروج 3.
- التوقعات من `manifest.json` (البناء يكتب `expect` و`reservation`)، أو ملف `--expect` بنفس المفاتيح: `tender_number`، `entity`، `date`، `validity_days`، `max_delivery_days`، `part3_required` (مفاتيح مثل `similar_work`، `liquidity`، `bid_security`، `registration`، `tax`، `social_security`، `manufacturer_authorization`)، `mode`.
- حساباتنا المصرفية: متغير `AQSA_OWN_ACCOUNTS` أو `حساباتنا.json` بمجلد المصنع (ما تنحط بالمستودع). أي حساب ثاني = غلط.
- `factory_agent` يدقق لحاله بعد كل `tender_build`/`tender_official` ويرجّع `send_blocked`.
- من الجلسة: `bridge.py fx check <مجلد هناك>`، `bridge.py check <مجلد محلي>`، و`bridge.py deliver <id> --manager --package <مجلد>` (أو `--fx-package`) يوكف الإرسال إذا اكو غلط.

## مصير سكربتات `scripts/suhail_tender_*`

ما انحذف ولا انتقل شي. المفيد صار مكتبة بـ `bot/laptop/factory/engine/evidence.py`:

| السكربت | المفيد منه | صار وين |
|---|---|---|
| `suhail_tender_offline_pipeline.py` | فحص المصادر (`confine_source_dir`)، البصمات، بنود الوثيقة (`tender_requirements_v2.build`) | `evidence.confine` و`evidence.fingerprint` و`evidence.requirements` ← `tender_engine.py requirements` |
| `suhail_tender_compile.mjs` | بصمة المرفقات وحصرها بمجلد | نفس `evidence.fingerprint/confine` |
| `suhail_tender_bind_evidence.mjs` | إعادة البصمة قبل الثقة بأي ملف | البصمة تنحسب وتنفحص وقت القراءة بـ `evidence.requirements` |
| `suhail_tender_prepare_factory.py` | تحويل المراجعة لطلب مصنع | ماكو حاجة: المحرك يبني مباشرة |
| `suhail_tender_full_draft.py` | أمر واحد يجمع المراحل | ماكو حاجة: `tender_engine.py` هو الأمر الواحد |
| `suhail_tender_ai_router.py` | توجيه الذكاء (مطفي ومو مستعمل) | ماكو حاجة |

## ينتظر موافقة حارث (لا تسويها بدونها)

السكربتات الستة فوك تنحفظ بـ `docs/archive/scripts-suhail-tender/` (نقل، مو حذف). لحد هسة **باقية بمكانها** لأن:
- `bot/local-studio/server.mjs` (سطر 359) يشغّل `suhail_tender_offline_pipeline.py`.
- `bot/laptop/r21_review_agent.py` يستورد `perform` منه.
- اختبارات R18–R21 (`tests/suhail-*.test.mjs`، `tests/test_suhail_*.py`) تفحصهن.

لمّا حارث يوافق: نحوّل الاستوديو المحلي وr21 لـ `tender_engine.py`، ننقل السكربتات واختباراتهن للأرشيف، ونشيلهن من `npm run check` بنفس طلب الدمج.
