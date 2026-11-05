# سُهيل — تسليم محرك التسعير الاستدلالي لخطة P

## النطاق
هذا التنفيذ مستقل داخل `bot/aqsa-core/src/pricing/` واختباراته فقط.
لا يغير Cloudflare أو UI أو مصنع المستندات، ولا يستدعي موقعاً حقيقياً من تلقاء نفسه.
تم العمل على ZIP المرفق `Aqsaalfurat-main (17).zip`؛ لم يحتوي سجل Git،
ولذلك لا يمكن إثبات أنه نفس commit `f685efd8` قبل المقارنة على الفرع لدى المسؤول.

## واجهة النتائج من مصادر السوق المسموحة

```js
import {createPermittedApiPriceConnector} from './search/adapters.mjs';
import {createPricingSearch} from './search/index.mjs';
import {buildIndicativeTenderDraft} from './estimate/indicative.mjs';

const connector = createPermittedApiPriceConnector({
  id: 'AUTHORIZED_SOURCE_A',
  region: 'international',
  fetchOffers: async ({item, signal}) => {
    // يزوّد مسؤول المصادر هذا الاستدعاء. لا تضف بيانات وهمية.
    return {offers: await permittedApiClient.query(item, {signal})};
  },
});
const searchPrices = createPricingSearch({connectors:[connector]});
```

`offers[]` يجب أن يحمل لكل عرض سعر (وفق الصيغة الظاهرة أدناه):
- `id`, `amount` **سلسلة عشرية** موجبة، `currency` (رمز 3 حروف)،
  `price_unit`, `price_kind` (نطاق البيع، مثلاً `supply`)،
  و `offer_type` (`supplier_quote`/`catalog_price`/`documented_invoice`...).
- `source_url` رابط HTTPS مباشر لا يحمل رموز API أو كلمات مرور، و
  `description`, `observed_at` بصيغة ISO UTC، `version`,
  `geography`, `availability` (`available`/`unknown`/`unavailable`).
- `class`, `scope_type`, `spec`, `brand`, `model`, `size` من بيانات المصدر أو
  المطابقة الهندسية الموثقة؛ **لا تنسخها عميانياً من البند**.
- للأسعار الصينية أو الخارجية أضف `quote_basis:'EXW'` إذا كان هذا شرط السعر
  الحقيقي، ولا تكتب EXW إذا العرض FOB/CIF أو شرطه مجهول.
- نتائج الاستعلام تبقى `draft`، ولا يعد رابط منتج دليلاً على سعر شراء نهائي.

الموصل لا يحفظ كلمات مرور، ولا يجري طلبات شبكة بنفسه. الربط الخارجي
والمصادقة وحدود عدد الطلبات ومعالجة تأخر السوق مسؤول الطرف الآخر.
`createPricingSearch` يتولى تقييد الاستخدام والمهلة والتخزين المؤقت داخل العملية.

## حساب الكلفة الواصلة
استدعِ `estimateIndicativeItem({item,searchResult,fxRates,landedCosts,asOf})`.
إذا السعر EXW خارجي، يجب إدخال:
- صرف موثق المصدر بتاريخ حديث `fxRates`: `from`, `to:'IQD'`,
  `rate`, `as_of`, `observed_at`, `source_id`, `status`.
- سجل `landedCosts[offerId]` مع `component_basis:'per_pricing_unit'`
  وأربعة مكونات مستقلة `freight`, `insurance`, `customs`, `inland_transport`
  لكل واحد `amount`, `currency`, `source_id`, `observed_at`, `status`.
- أي مكون صفر يحتاج `zero_reason` مثبت. الكلفة المجهولة ليست صفراً.
- لا يتم تطبيق رسم افتراضي أو سعر صرف ثابت أو تعديل سوق يدوي مخفي.

حالات السعر العالمي دون بيانات شحن/صرف/رسوم ترجع سعر IQD = `null`
مع أسباب واضحة. كلفة EXW + المكونات تقدير غير معتمد، ولا يشمل
أتعاب عمل أو مهندسين بتفاصيل في التقارير.

## ملخص المناقصة
`buildIndicativeTenderDraft({items,searchPrices,fxRates,landedCosts,asOf,
requiredCostCategories,extraCosts,marginAssumption})` يوفر بنوداً بأسعار
تقديرية منخفضة الثقة ونطاقاً ناتجاً عن اختلاف المشاهدات **لا نطاق ثقة إحصائياً**.
عند نقص أي بند أو فئة تكلفة مطلوبة يبقى مجموع الكلفة والربح `null`.
الربح وسيناريو البيع الداخلي يحتاجان هامشاً معلناً وموافقاً عليه.

كل المخرجات `can_submit:false` و `can_approve:false`. لا تصلح كواجهة
اعتماد مالي ولا تنتقل إلى P6 الرسمي إلا بعد عقد مراجعة/تصديق منفصل.
المحرك الجديد لا ينشئ مناقصات رسمية ولا يغير أسعار البنود حسب التخميني.

## المطلوب من مسؤول الربط
1. توفير عينات حقيقية مأذون بها لمصدر صيني وعراقي (إن وجد)، من غير رموز وصول.
2. تثبيت mapping لمواصفات المواد ووحداتها وسياق البيع، وعدم اختلاق تطابق.
3. توفير أسعار صرف موثقة، وسياسة تقدير شحن/رسوم معلنة المصدر لكل فئة منتج.
4. التحقق من أسعار 10–20 بنداً بمراجع مستقلة؛ قِس الانحراف النسبي ومعدل تغطية البنود.
5. دمج هذا التعديل في فرع المشروع المطلوب بعد `git status`, `git rev-parse HEAD`
   والتأكد من عدم تعارضه مع تغييرات الفرع. **لم يُنشأ PR أو commit من ZIP.**
6. يبقى ربط Cloudflare والمصادقة والتخزين ونشر النتائج خارج نطاق هذا التسليم.

## فحص مستقل

```sh
cd bot/aqsa-core
npm test
npm run check
```

جميع بيانات الأسعار المستخدمة بالاختبارات **اصطناعية ومعلّمة**،
ولا تثبت دقة الأسواق العراقية أو الصينية.
