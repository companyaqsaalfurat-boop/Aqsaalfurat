## 2026-10-21 — Security Round 3 (test-only)
- Fixed real `/office/ai` tender-analysis tagging; differentiated 422 manager review validation errors.
- Routed sensitive device ACK through the serialized decision Durable Object; blocks revocation-before-ACK.
- Added isolated staging template and guard; production release remains NO-GO (source provenance, live testing, account security).

## 2026-10-21 — SUHAIL SECURITY ROUND 2 (TEST ONLY)
- Strong, serialized per-tender decision gate via a Cloudflare Durable Object; fail-closed authorization.
- Atomic D1 decision + audit batch; fail-closed LIVE decisions when bindings are missing.
- Added transactional rollback, outage, simulated multi-region stale KV and concurrent decision tests.
- No production deployment. See `README_SECURITY_FIX_ROUND2_AR.md` for blocking issues.

# Changelog — AQSA NEXUS COMMAND V2

## 3.0.0 — 2026-10-19 (أقصى ون: المكتب 3D داخل التطبيق)
- المكتب 3D صار وجه ثاني للتطبيق `/`: نفس الغرفة، وكل جهاز يفتح القسم الحقيقي داخل شاشته ويرجع للغرفة بدون تحميل صفحة.
- جهاز إشعارات جديد على ميز المدير، وضوء الطابعة يتبع آخر نتيجة مؤكدة («ما ندري» رمادي)، وتمييز الأشياء عند المرور.
- قرار المدير «ندخل / لا ندخل» بتأكيد (`/office/decide`)، ومقروء الإشعارات بالوسيط (`/office/read`).
- صفحة الطابعة، والأرشيف وأوامر اللابتوب من NEXUS، ووضع نهاري تلقائي.
- `/office` و`/nexus` باقيات احتياط.

## 2.1.0 — 2026-10-19 (التطبيق الموحّد)
- جرس إشعارات ودرج وصفحة «الإشعارات» داخل التطبيق، وتنبيه المتصفح اختياري؛ التلغرام يبقى احتياط.
- «يحتاج انتباهك» بالرئيسية، وشاشة مناقصات بكروت متحركة وفلاتر سريعة ودرج تفاصيل بزر «قيّمها».
- صفحة «القرارات»: أحكام التقييم والأوامر الحساسة المعلّقة (الموافقة نفسها تبقى بالتلغرام).
- شريط تنقل سفلي بالموبايل، وملف تطبيق (manifest وأيقونة) للإضافة للشاشة الرئيسية.
- الوسيط: `ap:list` و`itp:new` وأنواع feed جديدة، مع اختبارات.

## 2.0.0 — 2026-10-19
- إضافة واجهة `/` و`/hq` جديدة عربية RTL بهوية كحلية وتركوازية احترافية مع وضع فاتح.
- لوحة قيادة KPIs، المناقصات، المنتقاة، الطلبات، تقارير، CSV محمي ضد صياغات جداول ضارة.
- مساحة Claude/ChatGPT/Codex متصلة بطابور المهام الموجود.
- متابعة حالة اللابتوب مع أوامر استعلام محدودة من المكتبة الأصلية.
- تحسين عرض حالة مصادر البيانات ورسائل الخطأ والخصوصية.
- مسار `/healthz` بلا أسرار.
- مسار `/mcp` اختياري مغلق افتراضياً، بأدوات قراءة محددة ومصادقة Bearer.
- ترويسات أمنية إضافية لواجهة HQ والـJSON.
- ترقية مولد `bot/cloudflare/build.py` لإدراج HQ وإعادة توليد `bot/single/worker.js`.
- إضافة اختبارات Node.js وCI للـPR من دون نشر تلقائي.
- توثيق عربي لتسليم Codex، النشر، MCP، الأمان، التكاليف والاختبارات.
- الحفاظ على `office.html` و`nexus.html` وApps Script واللابتوب والجسر دون استبدال.

### لم يتم فعلياً
لا تعديل DNS أو حساب Cloudflare أو كود GitHub البعيد أو أسرار الإنتاج أو تطبيق اللابتوب. لا يوجد ضمان بنشر تلقائي عند رفع GitHub.
