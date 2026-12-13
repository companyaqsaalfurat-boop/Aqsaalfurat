# موقع الشركة العام (aqsasite)

صفحة معلومات الشركة بس، على `aqsaalfurat.com`. مفصولة تماماً عن الوسيط `aqsa-bot` والتطبيق: Worker ثاني، ملفات ثابتة من `site/public`، ماكو كود ولا قواعد بيانات ولا أسرار.

البوت والتطبيق وطباعة اللابتوب والمصنع يبقون شغالين على رابط الوسيط الداخلي:
`https://aqsa-bot.companyaqsaalfurat.workers.dev` (التطبيق: `/app/`). برنامج اللابتوب وApps Script ووبهوك تلغرام أصلاً يأشرون على هذا الرابط، فما يتأثرون.

## خطوات حارث بلوحة Cloudflare (مرة وحدة، بعد دمج طلب الدمج)
1. **Workers & Pages ← Create ← Import a repository** ← اختار مستودع `Aqsaalfurat`.
   - Project name: `aqsasite` (لازم يطابق `name` بـ wrangler.jsonc)
   - Advanced settings ← **Root directory**: `site`
   - Deploy command: `npx wrangler deploy` ← **Deploy**.
   - افتح رابطه `aqsasite....workers.dev` وتأكد الصفحة طالعة.
2. **aqsa-bot ← Settings ← Domains & Routes**: احذف `aqsaalfurat.com` و`www.aqsaalfurat.com` (هذا يشيل الدومين بس، الوسيط يبقى شغال).
3. **aqsasite ← Settings ← Domains & Routes ← Add ← Custom domain**: `aqsaalfurat.com`، وبعدها `www.aqsaalfurat.com`.
4. **aqsa-bot ← Settings ← Variables and Secrets**: إذا أكو متغير `CANONICAL_ORIGIN` احذفه، وإلا صفحات التطبيق على workers.dev تحاول تتحول للدومين.
5. بالموبايلات: افتحوا `https://aqsa-bot.companyaqsaalfurat.workers.dev/app/`، سجّلوا دخول من جديد، وضيفوا الأيقونة للشاشة الرئيسية بدل القديمة.

## الرجوع
اعكس 2 و3: شيل الدومين من `aqsasite` ورجّعه لـ `aqsa-bot`.

## تعديل الصفحة
عدّل `site/public/index.html` بس. الدمج على `main` ينشرها لحالها.
