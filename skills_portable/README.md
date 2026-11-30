# مهارات أقصى الفرات المحمولة (للحساب الجديد)

كل مجلد = مهارة وحدة (بيه `SKILL.md` + سكربتات وملفات). تشتغل **بدون المستودع**.

## الجديدة (من شغل 28–30/11/2026) — جاهزة للحساب الجديد
| المهارة | شنو تسوي |
|---|---|
| `aqsa-company-facts` | ثوابت الشركة، الكادر، العمل المماثل، آخر رقم صادر (258)، شلون تفهم حارث |
| `aqsa-official-letter` | أي كتاب على الفورمة الرسمية (عربي/انگليزي) صفحة وحدة، ويه نسخة مختومة؛ أمثلة تخويل وإبداء رغبة وطلب تسجيل |
| `aqsa-small-works-package` | حزمة عطاء أشغال صغيرة على سعر حارث: تقديم، فني، تجاري، تعهد واحد، معنونة الظرف، فحص ±20% |
| `aqsa-company-cv` | فصل الـ CV الثنائي (61 ص) لنسخة عربي ونسخة انگليزي، وأي CV هو الجديد |
| `aqsa-gov-email` | مسودة إيميل رسمي من info@ ويه التوقيع الإلكتروني (بدون إرسال) |
| `iraq-contracting-rules` | تعليمات 1/2025، جدول وزارة التخطيط (بدون عمل مماثل دون 5 مليار)، الأسيكودا والحوالات |

## القديمة من المستودع (`_from_repo`)
- تشتغل لحالها تقريباً: `aqsa-tender-package`، `company-profiles-letterheads`، `company-apology-letters`، `tender-register-archive`، `aqsa-boq-scan`.
- **تحتاج منظومة المستودع** (البوت، `bridge.py`، اللابتوبات، مفاتيح PC_KEY/BOT_KEY): `aqsa-laptop`، `aqsa-office-tools`، `aqsa-tender-study` (جزء إرسال الحكم للمدير). بالحساب الجديد استعمل منها القواعد بس، أو انقل المستودع ويّاها.

## التنصيب
- **claude.ai:** الإعدادات ← Capabilities ← Skills ← Upload، وارفع zip كل مهارة من مجلد `zips/`.
- **Claude Code:** حط المجلدات بـ `~/.claude/skills/` أو بـ `.claude/skills/` بمشروعك.
- المتطلبات للسكربتات: `pip install python-docx pymupdf pillow` و LibreOffice (للمعاينة PDF)، و Chromium/Playwright للمعنونة.

## تنبيه أمني
`aqsa-official-letter/scripts/data/stamp.png` = صورة ختم وتوقيع المدير المفوض. خلي الـ zip خاص، لا تنشره ولا ترفعه لمستودع عام.
