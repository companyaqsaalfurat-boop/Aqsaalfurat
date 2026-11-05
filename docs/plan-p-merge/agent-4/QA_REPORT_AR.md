# Agent 04 — QA / Plan P — 2026-11-05

## الأساس
- مصدر البداية: `SHARED/SUHAIL_REFERENCE_SOURCE_2026-11-04.zip` ضمن الحزمة المرفقة.
- Base archive SHA256 (وليس Git commit): `b96e3e8ec8618853e714b8e75f56fab7c8a8a8a9155a08015565756a0d65b89f`.
- Git commit الحقيقي: **UNAVAILABLE** (أرشيف ZIP بلا تاريخ Git). التحويل إلى commit أحدث مهمة مسؤول الدمج.
- خطة `SUHAIL_PLAN_P_IRAQ_PRICING_AR.md` الأصلية: **NOT PROVIDED IN ARCHIVE**؛ نص `START_HERE_AR.md` يصرّح بذلك. لا يمكن اعتماد فئات تكلفتها من دون ملفها.

## الاختبارات المنفذة
| المسار | النتيجة | الأثر |
|---|---|---|
| `node --test bot/aqsa-core/test/pricing-feasibility.test.mjs` | PASS **17/17** | T13,T14,T15,T18,T20 محلية + P7 |
| `node --test bot/aqsa-core/test/*.test.mjs` | PASS **62/62** | انحدار المحرك القديم والجديد |
| `npm run build` | PASS, exit 0 | توليد البناء المحلي؛ سجل تحذيرات artifact_tool عند بدء Python لكنها لم توقف البناء |
| `npm run check` | **TIMEOUT / NOT VERIFIED** | توقّف حد 42 ثانية بعد أكثر من 400 حالة نجاح، لا يوجد تقرير نهاية إجمالي |
| `python3 -m unittest discover -s tests -p test_*.py` | **TIMEOUT / NOT VERIFIED** | تجاوزت 35 ثانية من دون نتيجة إجمالية |
| P7 offline CLI ضد عينة معماة صورية | PASS | حالة واحدة مُقاسة؛ دقة السوق UNVERIFIED |
| XLSX generated ZIP CRC + XML parser | PASS | عشر مكوّنات OOXML؛ بلا CRC أو XML errors |
| XLSX import through artifact_tool | PASS | ست أوراق: ملخص، البنود، المصروفات، السيناريوهات، الأدلة، المخاطر |
| `git apply --check PATCH.diff` | PASS | patch يضيف ملفات Agent04 فقط |
| feature flag off default | PASS محلياً | التشغيل الفعلي للراوتر لا يزال تحت الدمج |

## حالة شروط القبول
- **T13 — PASS LOCAL:** 3 سيناريوهات؛ 20% هامش سعر بيع مختلف عن 20% زيادة على التكلفة؛ دقة الوحدات.
- **T14 — PASS LOCAL:** نقص بند مؤثر أو فئة إلزامية أو نسبة مفترضة يؤدي `total_* = null` ولا ربح.
- **T15 — PASS DOMAIN; BLOCKED INTEGRATION:** منع الأدوار غير المخولة، طلب `server_authorized`, سبب، نسخة وسجل مراجعة؛ ACL الحقيقية لم توصّل.
- **T18 — PASS LOCAL; BLOCKED INTEGRATION:** لا يشتغل إلا بعلم `'1'`، ولا يوجد تغيير في router.
- **T19 — PARTIAL / BLOCKED:** build PASS؛ check وPython غير مثبتين بسبب timeout؛ يعيد مسؤول الدمج التشغيل.
- **T20 — PASS LOCAL EXPORT; BLOCKED E2E:** نسخة CSV/XLSX وهش وG packet للحالة الداخلية؛ الربط الفعلي بالمدقق والمصنع G يتطلب الدمج واختبار بيانات متحقق منها.
- **P7 REAL MARKET ACCURACY — UNVERIFIED:** لا بيانات أسعار عراقية مستقلة للقياس. الأرقام في العينة اصطناعية ولا تعني السعر السوقي.

## احتياطات التنفيذ
- لا تغيير لملفات Agent 1/2/3 ولا `AGENTS.md` أو `src/index.mjs` أو Cloudflare worker أو D1.
- لا اتصال شبكي، ولا خدمات مدفوعة، ولا إرسال أو طباعة أو نشر أو اعتماد سعر.
- أي رقم في المعاينة والاختبارات خاص بـ**synthetic-only** وليس معلومة عن السوق العراقي.
- لا تقويم أو سعر صرف افتراضي؛ كل مدخلات السعر بالدينار العراقي وتحتاج إثبات تحويل upstream من Agent 3.
- النتائج `can_submit=false` و `official_document_allowed=false` دائمًا.
- إن تكررت تحذيرات تهيئة `artifact_tool` في بيئة المسؤول، يجب تمييزها عن خروج البناء الناجح ومراجعة سببها.
