# فحوص وتسليم AQSA ONE — 2026-10-20

الحالة: أول زيادة تطوير منفذة ومفحوصة، بدون نشر أو push أو تشغيل عمليات أعمال حقيقية.

## النتيجة النهائية

| الفحص | النتيجة |
|---|---|
| npm run build | ناجح؛ توليد المصدر المجمّع والموارد بأدوات المشروع |
| npm run check مع Chromium | 216 JavaScript:212 ناجح، صفر فشل،4 متجاوزة |
| Python unittest ضمن check |3/3 ناجحة |
| Python syntax ضمن check | ناجح |
| فحص الأسرار الموجود ضمن check | ناجح؛ فحص محدود مو ضمان شامل |
| تطابق موارد dev-assets مع المصدر |10/10 مطابقة |
| git diff --check | ناجح |

أمر التحقق الكامل المستعمل:

```bash
AQSA_PLAYWRIGHT=/opt/codex/runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright-core \
AQSA_CHROMIUM=/usr/bin/chromium npm run check
```

مسارات المتصفح أعلاه تخص هالبيئة. الفحوص الأربعة المتجاوزة تخص PowerShell لأن pwsh غير منصّب. السجل الكامل: evidence/final-check.log؛ البناء: evidence/build.log.

اختبارات Chromium ضمن النتيجة تشمل9 اختبارات AQSA ONE جديدة و4 اختبارات المتصفح السابقة المحدّثة لتجربة سهيل المباشرة. هي متصفح حقيقي وخادم HTTP ومنفّذ ومحرك CORE حقيقيان؛ بيانات المناقصات والتعرف والنطق والجهاز محاكاة موسومة. مو دليل على صوت مسموع أو ويندوز المكتب.

## أدلة السلوك

- البحث بالمحافظة والكهرباء يغيّر قائمة النتائج المعروضة، ويستبعد المدني وبغداد ببيانات الاختبار.
- «افتح الثانية» يطابق ID وترتيب وعنوان النتيجة الثانية؛ التفاصيل والتحليل يعرضان نفس ID والعنوان.
- نفس التسلسل يمر عبر النص والتعرف الصوتي المحاكى. النقر والأسهم يحدثان سياق الخادم بنفس معرّف المناقصة.
- التحديث وإعادة عرض التبويب ما يستبدلان ترتيب البحث النشط.
- إدخال عرض مزوّر أو ID متعارض أو أمر غير مسموح يُرفض. الموافقة الصوتية ما تسجل موافقة أو مهمة حساسة.
- جلسة المدير ما تنفذ أوامر حارث، و/admin يرفض الزائر والمدير ويقبل جلسة المالك الحالية فقط.
- البحث/التحليل/الكلفة المنفية تطلب توضيح. غياب الأسعار أو المتطلبات يبقى ظاهراً، بلا اختلاق.
- نتائج طلب قديم اكتمل بالخادم لكن جوابه انحجب أو انقطع ما يصير مرجعاً مخفياً لـ«الثانية». الواجهة تغير المحادثة وتمسح المراجع غير المؤكدة؛ المهام السابقة تبقى وتستمر متابعتها.
- رجوع80 ثانية قابل للضبط، جلسة منتهية تقفل وتمسح العرض، ورفض المايك/غياب النطق/تعطله يبقي الكتابة متاحة.
- فحوص الصوت تنتظر onstart قبل حالة الكلام وتفحص الأصوات المتأخرة والمهل والأحداث القديمة والكتم ومستوى الصوت.

## إصلاحات أثبتتها اختبارات فاشلة أولاً

الأوامر «افتح الثانية/حللها/ارجع للمناقصات»، غياب تعليمات العرض، اختيار ID بالنقر، الأفعال المنفية، تعارض هوية المناقصة، فقد سياق النتائج بعد انقطاع جواب مكتمل بالخادم، وتوجيه الصفحة الرئيسية/حماية الإدارة.

الفحص الموسع كشف قصاً أفقياً حقيقياً: العنصر الزخرفي وسّع حاوية RTL من1280 إلى1530، وتمرير داخلي -250 حرّك المحتوى250px. الإصلاح يستعمل overflow:clip مع flow-root. فحص حتمي يكرر24 محاولة تمرير وتركيز وscrollIntoView خلال الهدوء والنتائج والتفاصيل والتحليل بعرض1280 و390؛ كل الحدود والإزاحات صحيحة. المتصفحات القديمة بدون overflow:clip تبقى على fallback؛ الأفضل تجربة Chromium حديث على عتاد المكتب.

## الصور والأداء

لقطات النص والمايك المحاكى والتفاصيل والتحليل داخل evidence/. desktop-second-analysis.png وphone-second-analysis.png تبينان تحديد SYNTHETIC-TWO بلا قص، وبدون بيانات إنتاجية خاصة.

آخر الفحص الشامل سجّل DOMContentLoaded محلياً؛ القياسات تختلف مع الحمل المتزامن. الاختبار المنفصل بعد الإصلاح سجل تقريباً473ms للدسكتوب و800ms للهاتف،15 مورد و341 عنصر DOM بحالة التحليل. هذا smoke check على جهاز التطوير، مو benchmark للابتوب الضعيف أو اختبار تشغيل لساعات.

## المراجعة والاستقلالية

وكلاء التنفيذ الفعليون: backend_impl وui_impl وvoice_impl وbrowser_impl، بملكية ملفات منفصلة. مراجعتان مستقلتان للصوت/التوجيه والباكند/الواجهة، ثم مراجعة شاملة مستقلة، وافقت على النطاق بعد إصلاح حالتي فقد السياق وقص RTL. لا ادعاء بوكلاء أو عمل خلفي بعد انتهاء الجلسة.

صفر استدعاءات AI/OCR أو صوت مدفوعة ضمن هالتنفيذ والفحص. لا نعتبر هذا قياس فاتورة شهرية أو تحقيق هدف20–40 دولار؛ التفعيل والقياس مؤجلان.

## الباقي

الصوت والمايك الحقيقيان، Windows PowerShell5.1، المصنع على الجهاز، D1/workerd الفعلي، ترحيلات الحساب البعيد، أمان الترقيم والطباعة، ربط تحليل دائم بالقرار، تكامل معرفة/OpenAI وحدود الميزانية والدومين المخصص ما انثبتت بهالزيادة. ماكو نشر أو تغيير أسرار أو DNS أو طباعة أو مراسلات. راجع README_AR.md وPLAN.md للاستئناف.

## نسخة الكود وسجل الملفات

Commit الكود المفحوص: `0188865` على `feature/aqsa-one-suhail-first`؛ الأساس `88c31e1`. نسخة العمل `/workspace/aqsa-one`؛ checkout الأصلي `/workspace/Aqsaalfurat` بقي بدون تغيير. لا push أو دمج إنتاجي.

```text
bot/aqsa-core/src/index.mjs
bot/aqsa-core/src/tenders/engine.mjs
bot/cloudflare/aqsa-executor/executor.mjs
bot/cloudflare/aqsa-executor/intents.mjs
bot/cloudflare/aqsa-executor/test/suhail.test.mjs
bot/cloudflare/aqsa-executor/validation.mjs
bot/cloudflare/aqsa-integration/dev-assets.json
bot/cloudflare/aqsa-integration/worker.mjs
bot/cloudflare/aqsa-live/index.html
bot/cloudflare/aqsa-live/src/api.mjs
bot/cloudflare/aqsa-live/src/app.mjs
bot/cloudflare/aqsa-live/src/model.mjs
bot/cloudflare/aqsa-live/src/voice.mjs
bot/cloudflare/aqsa-live/styles.css
bot/cloudflare/aqsa-live/test/suhail-ui.test.mjs
bot/cloudflare/aqsa-live/test/voice.test.mjs
bot/cloudflare/worker.js
bot/single/worker.js
scripts/aqsa-live-dev.mjs
tests/aqsa-live-browser.test.mjs
tests/aqsa-one-browser.test.mjs
tests/aqsa-one-contract.test.mjs
tests/aqsa-one-routing.test.mjs
tests/aqsa-worker.test.mjs
tests/worker.test.mjs
```
