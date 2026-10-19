---
name: aqsa-boq-scan
description: Write unit prices, line totals, amounts in words, and table totals directly onto a scanned (CamScanner) bill of quantities PDF so it keeps the entity's original layout. Use when Harith sends a scanned جدول كميات and says «نزّل الأسعار بيه» / «سوي PDF» with his unit prices.
---

# تسعير جدول الكميات على المسح نفسه

مثال شغّال: `work/كهرباء كركوك 1-2026/` — `boq.py` (الكميات والأسعار) و`fill_scan.py` (الكتابة على المسح).

1. انقل الكميات من المسح لـ `boq.py` (TABLES) وأسعار حارث لـ PRICES. **الأسعار = سعر المفرد**؛ الكلي = الكمية × المفرد (assert).
2. إذا حارث انطى سعرين مختلفين لنفس الشغلة بقاطعين، اسأله (بالمثال گال «اعتمد على القاطع الأول»).
3. حوّل المسح لصور 250 dpi (`pdftoppm -r 250 -png`)، ولكى خطوط الجدول: صف أفقي إذا الأسود > 45% من العرض، وعمود إذا > 80% من ارتفاع الجدول (الكود بـ `fill_scan.py` يستعمل إحداثيات طلعت بهذي الطريقة؛ لكل مسح جديد طلّعها من جديد).
4. اكتب بـ PIL (raqm مفعّل، `direction='rtl'`، خط DejaVuSans-Bold): المفرد رقماً، المفرد كتابةً (`tafqit.number_words(n)+' دينار'`)، الكلي، ومجاميع كل جدول. حجم الخط يصغر لحد ما يدخل الخلية.
5. احفظ PDF، وشوف الصفحات بالعين قبل ما تدزه. قارن المجموع بالتخميني وگول لحارث.
6. ارفع للمستودع بـ `work/<المناقصة>/`، ودز الملف لحارث.

إذا حارث يريد جدول مرتب بالترويسة بدل المسح: استعمل `aqsa-office-tools` نوع «جدول كميات».
