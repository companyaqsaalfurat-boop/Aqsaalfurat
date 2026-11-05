# تسليم مراجعة تسعير كهرباء سُهيل — Codex / Claude Code

**اقرأ** `docs/plan-p-merge/ELECTRICAL_REALITY_AUDIT_AR_2026-11-05.md` أولاً.

**ما أُثبت:**
- اختبار كهرباء LMD-17 الاصطناعي كشف سعر كف 379,025 دينار من توزيع التخميني، مقابل رقم المستخدم التقريبي 23,000 لنوع يحتاج مطابقة.
- لا يوجد تسعير حي من Plan P. `src/pricing/integration/preview.mjs` تجريبي وصار يرفض التدقيق بدون أدلة.
- أصبح `lmd_tender.build()` يرفض إنشاء مناقصة حقيقية بالسعر القديم؛ يحتفظ فقط باختبار الوثائق الاصطناعية.
- أصلحت تطبيع وحدة `سيت` ووضّحت سياسة P داخل AGENTS/CLAUDE.
- الدراسة الكهربائية **غير مكتملة**: 0/5 عروض موثقة وكلفة وربح غير قابلين للحساب. لا تعرض أرقام ربح مختلقة.

**إعادة تشغيل:**
```
npm test --prefix bot/aqsa-core
OAI_IS_JUPYTER_KERNEL=0 python3 -m unittest discover -s tests -p 'test_plan_p_*.py'
OAI_IS_JUPYTER_KERNEL=0 python3 -m unittest discover -s tests -p test_lmd_tender.py
OAI_IS_JUPYTER_KERNEL=0 python3 -m unittest discover -s tests -p test_tender_engine.py
cd bot/aqsa-core && node scripts/electrical-lmd-recheck.mjs
```

**العمل التالي الضروري:** بوابة Plan P موثوقة لجميع مسارات المصنع، مراجعة الأدلة مع بيانات الأسعار العراقية، قبول بيانات المالك السابقة كتقديرات معلومة المصدر والثقة، ومعايرة نتائج الكهرباء والإنشاءات بمراجع أسعار حقيقية قبل السماح بأي حزمة مسعّرة أو تقييم ربح. لا تُفعّل الطريق القديمة لتجاوز الحاجز. لا تنشر بدون موافقة.
