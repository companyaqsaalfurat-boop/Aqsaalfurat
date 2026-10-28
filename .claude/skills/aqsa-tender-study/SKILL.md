---
name: aqsa-tender-study
description: Analyze an Iraqi tender or invitation for Aqsa Al-Furat and send a clear go/no-go verdict to the manager via the bot before any package is built. Use whenever Harith sends a tender, invitation (دعوة), announcement, or asks «ندخل لو لا».
---

# دراسة المناقصة (قبل أي حزمة)

هذا الجزء يحتاج تفكير؛ إذا انت نموذج صغير وما متأكد من حكم، گول لحارث «تحتاج مراجعة» بدل حكم غلط.

0. **جرّب المحرك أول (مجاني، بلابتوب حارث):** `python bot/laptop/factory/tender_engine.py study <وثائق.pdf> --json دراسة.json`. إذا رجع `human_review_required` (نموذج معروف مثل LMD) خذ الحقول والتناقضات منه وكمّل الخطوات من 3. إذا رجع `unsupported_or_unreadable` ادرسها إنت بالخطوات تحت. الدراسة ما تجيز البناء.
1. اجمع المصادر: ملف حارث، والمنصة itp.iq (`api.itp.iq/api/bus/tenders/get` POST `{page:0,count:100,closeDateFrom}` بـ User-Agent متصفح؛ الملفات بـ `tenderFiles[].url`، صور PDF تنقرا بالعين).
2. طلّع: الجهة، الرقم، النطاق، التخميني، المدة، الغلق، سعر الوثيقة، التأمينات الأولية، حسن التنفيذ (غالباً 5%)، شروط الدفع (انتبه «من واردات الجباية» / «حال توفر السيولة»)، الغرامات.
3. الأهلية: عمل مماثل (غالباً ≥30% من التخميني، عقد واحد)، السيولة، التصنيف (درجة خامسة: تأكد من السقف)، تخويل مصنع، شهادات.
4. الفلوس بالتخميني: ضريبة 2.7%، طوابع ~0.4%، ونشر المنصة على اللي ترسى عليه.
5. أي تناقض بالوثيقة (أرقام مختلفة بين الأجزاء، وحدات غلط) اذكره.
6. الحكم: «ندخل / لا ندخل / ندخل بشرط ...» ولماذا، بسطور قصيرة.
7. دزها للمدير دائماً: `cd bot && python3 bridge.py notify manager "<الدراسة>"` واحفظها بـ `work/<اسم المناقصة>/دراسة - للمدير.txt`.
8. لا تبني حزمة ولا تطبع إلا بعد «ندخل» (أو حارث يطلب صراحة).
9. بعد «ندخل» (LMD): `python bot/laptop/factory/tender_engine.py build <وثائق.pdf> --config cfg.json --templates <كتب حزمة سابقة> --out <مجلد> --pdf` مسودة أول (العدد: مسودة)، وبعد مراجعة حارث نفس الأمر ويه `--official --decision "<رقم طلب البوت أو تاريخ قرار المدير>" --archive`. الأرقام تنحجز من `الشركات.json` بمجلد المصنع بالدرايف (`AQSA_FACTORY_DATA`). المقاولات (الجزء الرابع/كلفة/جدول كميات): `tender_engine.py part4 <طلب.xlsx>`. بعدها PDF للمدير بالبوت (upload ثم deliver --manager) ولا طباعة إلا بعد «✅ اطبعه».

مثال كامل: `work/كهرباء كركوك 1-2026/دراسة - للمدير.txt`.
