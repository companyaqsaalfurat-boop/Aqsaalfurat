# تقرير التدقيق العدائي المستقل — SUHAIL Tender Compiler (المراحل 1–5)
التاريخ: 2026-10-23  
الملف المفحوص: `SUHAIL_TENDER_COMPILER_AUDIT_REMEDIATED_ALL_CHANGES_REVIEW_ONLY(1).zip`  
بيئة الاختبار: Linux، Python 3.13.5، Node.js v22.16.0، نسخة مشروع AQSA المنظفة المحلية؛ **لا اتصال API مدفوع، ولا Cloudflare حي، ولا Windows فعلي**.

## A. PROJECT VERDICT

**REJECTED — FIXES / VERIFICATION REQUIRED** للاعتماد الإنتاجي أو الدمج دون شروط في أحدث `main`.
يسمح بطرح **Patch مراجعة مصحّح** على فرع مستقل للمزيد من الفحص؛ ولا يعدّ موافقة على النشر أو على صحة مستندات مناقصات فعلية.

## B. AUDIT SUMMARY

- الملف المرفوع يحوي **32 مدخلاً** في ZIP، منها ملف `PATCH_MANIFEST_SHA256.json` وملف Python bytecode متولد. فُحصت أسماء ZIP بحثاً عن اجتياز المجلدات والروابط الرمزية، وتم استخراجها في مساحة منفصلة.
- أرقام manifest: **31 ملفاً**؛ تطابقت جميع أحجامها وبصماتها SHA-256 محلياً مع الحزمة الأصلية.
- الحزمة Patch ناقص الاعتماد على نفسه: تحتاج مستودع AQSA الأساسي. اختُبرت داخل نسخة تركيب محلية من `AQSA_clean_code_2026-10-23.zip`، **وليست آخر GitHub main**.
- ثلاث **فجوات جديدة مثبتة** باختبارات عدائية مستقلة (منها اثنتان High، وواحدة Medium/High). ثلاثتها **أُصلحت في نسخة المراجعة**.
- خطأ تسليم منخفض الأولوية: وجود `scripts/__pycache__/suhail_tender_ai_router.cpython-313.pyc` داخل الملف الوارد؛ **استُبعد من التسليم المصحح**.
- ملفات كود عُدّلت: 2؛ اختبارات جديدة: 1؛ وثيقة تقرير جديدة: 1؛ manifest جديد.
- تكامل Live مع سُهيل، Cloudflare، Windows والطابعة: **UNVERIFIED**؛ لا يوجد استخدام لمفاتيح حقيقية.

## C. CRITICAL FINDINGS (مرقمة مع خطورة واقعية)

| ID | الخطورة | المكان | دليل إعادة الإنتاج | أثر المستخدم | الحالة |
|---|---|---|---|---|---|
| SR-01 | High | `bot/laptop/factory/tender_part4_fill.py` — `get_slots`, `make_draft` | قالب صحيح العنوان، دمج خانتي الوحدة والكمية في صف BOQ: خرجت الوحدة `قطعة` والكمية `قطعة` بدلاً من `2` مع إعلان نجاح | إفساد كميات ووحدات التسعير | **FIXED + TESTED** |
| SR-02 | Medium/High | `scripts/suhail_tender_ai_router.py` — `route` | مزود Mock يعيد تكلفة معلومة ومراجعة غير صالحة: رفضها الكود لكن ledger احتفظ `actual_micro=NULL` | عدم توثيق التكلفة المعلومة وتعقيد ضبط الميزانية | **FIXED + TESTED** |
| SR-03 | High | `bot/laptop/factory/tender_part4_fill.py` — `check_docx` | حقول Word من نوع `w:fldSimple` بقيمة `INCLUDEPICTURE` مرت دون رفض رغم غياب علاقة `.rels` خارجية | تعليمات حقل خارجي تبقى داخل مستند يُفتح في Word؛ السلوك الفعلي في Word غير مختبر | **FIXED + TESTED** |
| SR-04 | Low | `scripts/__pycache__/...pyc` | ملف مترجم ضمن ZIP المطور | تلوث مستودع وفارق بيئي | **REMOVED FROM DELIVERY** |
| SR-05 | High — Gate | غياب تكامل مثبت مع واجهة سُهيل وخط Cloudflare/Windows | الحزمة CLI + Patch فقط؛ لا دليل E2E حي | الوظائف الموعودة غير مثبتة على بيئة العمل | **OPEN — UNVERIFIED** |
| SR-06 | High — Gate | وثائق الجهة/OCR والقوالب الفعلية | SHA لا يثبت أصالة الجهة، وPDF المصور يطلب مراجعة/OCR؛ القوالب محدودة | احتمال ناقص/خاطئ في العطاء الفعلي | **OPEN — UNVERIFIED** |

**ملاحظة:** لا يثبت فحص SR-03 حصول تسريب أو تحميل خارجي فعلي عند فتح Microsoft Word؛ يثبت فقط أن فلتر الكود سمح بتعليمات ذات قدرة على الربط الخارجي.

## D. FIXES APPLIED

1. `bot/laptop/factory/tender_part4_fill.py`: فحص حقول Word (`fldSimple` و`instrText`) داخل أجزاء XML المتصلة بـ Word، ومنع تعليمات `DDE/DDEAUTO/INCLUDEPICTURE/INCLUDETEXT/LINK/DATABASE` والروابط الخارجية عبر حقل HYPERLINK؛ مع السماح بحقل الصفحة `PAGE`. لا يُعد ذلك حماية مطلقة من كل بناء OOXML غير موثوق.
2. الملف نفسه: منع دمج خانات البيانات الحساسة في **كل صف من القالب**، مو مجرد الترويسة. وبعد الحفظ يتم التحقق من الوحدة والكمية بجانب رقم البند والوصف.
3. `scripts/suhail_tender_ai_router.py`: تسجيل الاستهلاك المعلوم من المزود **قبل** التحقق الدلالي من محتوى الرد، من دون تخزين الرد الخام غير الموثوق. إذا كان الاستخدام أكبر من الحجز تتحول الحالة إلى `budget_overrun_suspended`. حالات تعذر معرفة الفاتورة بسبب timeout تظل تحتاج تسوية بشرية.
4. `tests/test_suhail_independent_audit.py`: ثلاثة اختبارات منع رجوع جديدة. أُثبت فشلها على نسختها قبل الإصلاح، ونجاحها بعده.
5. استبعاد Bytecode المتولد من ZIP المصحح؛ لا حذف للملف الأصلي أو لبيانات شركة.

## E. TEST RESULTS — أوامر ونتائج

| اختبار | الأمر | النتيجة | الدليل |
|---|---|---|---|
| فحص ZIP والـ Manifest | فحص ZIP + حساب SHA-256 محلي | 31/31 بصمة صحيحة؛ لا أسماء استخراج خطرة مكتشفة | جلسة التدقيق |
| اختبارات Node للمناقصة | `node --test tests/suhail-tender-compiler.test.mjs tests/suhail-tender-stage2.test.mjs tests/suhail-strict-audit-regression.test.mjs` | **17/17 ناجح** | `round2_0.log` |
| اختبارات إصلاحات المطور | `python -m unittest discover -s tests -p 'test_suhail_strict_audit_regressions.py' -v` | **8/8 ناجح** | `round2_1.log` |
| اختباراتنا المستقلة | `python -m unittest discover -s tests -p 'test_suhail_independent_audit.py' -v` | **3/3 ناجح** | `round2_2.log` |
| الاختبارات الكاملة لـ Python | `python -m unittest discover -s tests -p 'test_*.py' -v` | **50/50 ناجح** | `all_python_tests.log` |
| اختبارات Node الشاملة | الجزء المنفّذ من `npm run check` | **394 ناجح، 25 متجاوز، 0 فاشل** من 419 | `npm_run_check_timeout.log` |
| البناء | `npm run build` | **exit 0** | `round2_3.log` |
| فحص محلي للأسرار | `python scripts/safety_scan.py` | **exit 0**؛ محدود بتغطية السكربت | `static_0.log` |
| فحص صياغة Python | `python -m py_compile ...` | **exit 0** | `static_1.log` |
| Node syntax | `node --check bot/aqsa-core/src/tenders/source-evidence.mjs` | **exit 0** | `static_2.log` |
| أمر الفحص الموحد | `npm run check` | **TIMEOUT بعد 52 ثانية**، وليس نجاحاً رسمياً للأمر ككل | `npm_run_check_timeout.log` |

بيئة التنفيذ أظهرت traceback غير قاتل من تهيئة أداة Spreadsheet (`artifact_tool`) عند تشغيل بعض Python، رغم رموز الخروج الناجحة. لم نخفه أو نخلطه مع فشل اختبارات المشروع.

## F. PERFORMANCE COMPARISON

**غير مثبت**: لا توجد بنشماركات قبل/بعد موثوقة مع عتاد إنتاج، ولا يجوز الادعاء بتحسن أداء.

## G. SECURITY VERDICT

مراجعة ساكنة + اختبارات محلية عدائية لبعض المسارات ذات الخطورة. أُغلق SR-03 ضمن الاختبارات المتاحة، وأُبقيت مخاطر المفاتيح والخصوصية والرخص والاعتماديات وتفويض Windows والتشغيل الحي في حالة **UNVERIFIED**. نجاح `safety_scan.py` لا يساوي تدقيقاً أمنياً شاملاً. لا توجد موافقة بتنفيذ هجوم على خدمات حية.

## H. REGRESSION VERDICT

نجحت 50 اختبارات Python، و394 اختبار Node، والبناء. بقيت 25 حالة Node متجاوزة. اختبارات الصوت الفعلي وWindows والطابعة ونسخ PDF البصرية لم تُنفذ. لا توجد شهادة توافق مع جميع قوالب المناقصات العراقية.

## I. REPOSITORY READINESS

الحزمة المصححة جاهزة **للمراجعة في فرع عمل فقط**، وليست جاهزة للنشر الإنتاجي أو الدمج الآلي. توجد `.gitignore` وGitHub workflow في النسخة الأساسية المحلية، لكن **لم يُثبت وجود env example مناسب للمستودع الحالي**. يجب المقارنة مع أحدث `main` وإجراء Code Review ومراجعة قوالب فعلية وفحص الأسرار في Git staged diff قبل الموافقة. لا `push` ولا `merge` ولا نشر جرى.

## J. REMAINING RISKS AND RELEASE BLOCKERS

- **AQ-09**: تكامل حقيقي من واجهة/الصوت حتى Worker وWindows وإيصالات الموافقات والإلغاء وإعادة المحاولة والطباعة.
- **AQ-10**: أصالة مستندات الجهة، الملاحق، متطلبات كل مناقصة، OCR، والتحويل البصري PDF/Word.
- أدوات OpenAI/Anthropic: بيانات فعلية وتصنيف معلومات الشركات وحماية الفواتير والتحكم المركزي بالصرف؛ دون اتصال/API في هذا التدقيق.
- صلاحيات المدير وMFA، حماية واجهات Cloudflare، حدود Workers D1/KV/R2 وسلوك الانقطاعات: تحتاج Staging حقيقي.
- 25 اختبار Node متجاوزاً، ومتطلبات cross-browser والصوت باللهجة العراقية وWindows Hardware: UNVERIFIED.
- لا يمكن إثبات انعدام كل الثغرات أو أمان 100%.

## K. DELIVERABLES + FIVE-ANGLE REVIEW

- `SUHAIL_REVIEW_HARDENED_PATCH_2026-10-23.zip`: Patch المطور (بدون bytecode) مع إصلاحاتنا واختبارات جديدة وهذا التقرير وmanifest معاد حسابه.
- `SUHAIL_REVIEW_HARDENING_2026-10-23.diff`: الفارق بين الحزمة المستلمة والنسخة المصححة لملفين + اختبار جديد.
- **Reviewer A — Security:** SR-03 مغلق محلياً؛ المراجعة ضد Word الحقيقي ومفاتيح API مفتوحة.
- **Reviewer B — Reliability:** SR-02 مغلق للاستخدام المُبلغ به؛ حالات billing مجهولة/timeout تحتاج سياسة تسوية.
- **Reviewer C — Architecture:** Patch قابل للتكامل مبدئياً، لكنه CLI وليس خدمة حية مثبتة.
- **Reviewer D — QA:** SR-01 مغلق بثلاثة سيناريوهات عدائية؛ 25 skipped وE2E حقيقي مفتوحة.
- **Reviewer E — Release:** فحوص build وunit ناجحة منفصلة؛ latest main/staging/Windows/CI غير مثبتة. **No GO**.

هذه زوايا مراجعة متعددة من **مراجع واحد**، وليست خمسة مراجعين أو وكلاء مستقلين.

### طريقة الدمج المقترحة

1. احتفظ بملفك الأصلي. فك الحزمة المصححة في فرع مراجعة من أحدث GitHub main، ولا تنسخها عشوائياً على الإنتاج.
2. راجع ملف `.diff`، وافحص الفروق مع ما هو موجود بالفعل في `main`، ثم نفذ نفس الاختبارات.
3. اجعل قرار النشر مشروطاً باختبار مناقصة فعلية مع بيانات منقحة وأصل موثوق، وWindows وCloudflare staging، وموافقة مدير موثقة.

**القرار النهائي: لا موافقة إنتاجية، ولا يجوز القول إن المتبقي مجرد مفتاح API.**
