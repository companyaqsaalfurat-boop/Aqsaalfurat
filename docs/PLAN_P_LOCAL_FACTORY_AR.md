# ربط Plan P بالمصنع المحلي

المسار الجديد يعمل على اللابتوب: قراءة PDF فعلي ثم حساب Plan P ثم سبعة مستندات من قوالب الشركة ثم PDF مدمج. جميع المخرجات مسودات داخلية. غياب الأسعار لا يوقف تجربة الحزمة: يظهر «غير مسعّر» ويظل المجموع مجهولاً. لا توجد إعادة توزيع على التخميني.

## التشغيل

شغّل Python مع Node متوفرين في PATH:

```
python bot/laptop/factory/lmd_tender.py build invitation.pdf --config config.json --templates templates --out result --pdf-out
```

الإعدادات الأساسية:

```json
{
  "pricing_engine": "plan_p",
  "draft": true,
  "pricing_as_of": "2026-11-05",
  "date": "05/11/2026",
  "delivery_days": 60,
  "pricing_input": "pricing-evidence.json"
}
```

ملف pricing_input يستعمل عقد المعاينة الموجود نفسه: governorate وpage_refs (مفتاح رقم البند وقيمة مثل invitation.pdf#page:37) وreviewed_boq_ids وapproved_observations_by_boq وevidence وextra_costs وpolicy وmargin_assumption. معرفات البنود LMD-1 إلى LMD-9 حسب الدعوة. راجع tests/test_plan_p_factory_adapter.py لمثال أسعار اصطناعية لاختبار الربط. يمكن تمرير كائن داخل config بدل مسار ملف.

يُعاد حساب الأسعار داخل Node من الصفوف المستخرجة، ولا يقبل المولّد قائمة أسعار محسوبة خارج هذا الطريق. القيم الظاهرة تقديرات كلفة من الأدلة المطابقة، وليست أسعار بيع معتمدة. السيناريوهات والكلف الإضافية والمخاطر محفوظة في plan_p_snapshot.json؛ اعتماد عرض تجاري رسمي يحتاج مسار اعتماد وإقفال سعري مستقل، لم يُنفذ هنا.

## الحدود الحالية

- لا يتصل هذا الأمر بمجهزين أو مواقع أسعار تلقائياً؛ مصدر الأدلة ملف محلي.
- لا يشغّل أرقام صادر ولا طباعة ولا إرسال رسمي. draft=false أو outgoing_start يُرفضان.
- لا يغيّر الاستثناء الصناعي القديم، ولا يتيح توزيع السعر المستهدف للدعوات الحقيقية.
- التحويل إلى PDF يحتاج Word أو LibreOffice.
- البنود والشروط المقروءة لا تعني تحقق الأهلية أو توافر تخويلات الشركة.
