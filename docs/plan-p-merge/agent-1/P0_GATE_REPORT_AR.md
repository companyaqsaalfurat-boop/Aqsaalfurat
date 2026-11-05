# P0 — تقرير حاجز التسعير القديم (Agent 1)
التاريخ: 2026-11-05 — تنفيذ محلي فقط

- `bot/laptop/factory/lmd_tender.py::distribute(items, total, prices)` (الأسطر 204–236 في الأساس) يوزّع `total` المحدد مسبقاً حسب نسب `lmd_reference_prices.json` ثم يصحح الفارق.
- `build()` يستدعي `distribute` ويكتب أسعار الوحدات بالمستندات التجارية والقسم الرابع؛ هذي أسعار تولّدها خوارزمية توزيع المجموع، ليست استشهاداً بسوق العراق.
- المسار القديم `tests/test_lmd_tender.py::Prices.test_total_is_exact_and_ratios_kept` يثبت خصيصاً تطابق المجموع، وليس صحة سعر السوق.
- لذلك ممنوع تمرير ناتج `distribute` أو أرقام `lmd_reference_prices.json` إلى Price Ledger بصفتها verified. مثال «كف محولة» 142850 مرجع توزيع تاريخي، وملاحظة 23000 غير كافية لتعريف سلعة/سعر سوق.
- إصلاح متوافق: وسم قائمات `distribute` ومخرجات build والوثائق السعرية `legacy_not_verified`، وحارس قبول لطبقة P يرفض هذا المسار، من دون تغيير معادلة التوزيع القديمة.
- كل نقاط ربط P مع Router/Estimator/ACL مشتركة وتحتاج مسؤول دمج. العلم SUHAIL_PRICE_ENGINE_ENABLED يظل 0؛ لا إنتاج ولا عروض مرسلة.

Base archive SHA-256: b96e3e8ec8618853e714b8e75f56fab7c8a8a8a9155a08015565756a0d65b89f
Git SHA: غير متوفر، الملف المرجعي لا يحوي .git.
