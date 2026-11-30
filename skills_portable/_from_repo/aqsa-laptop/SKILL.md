---
name: aqsa-laptop
description: Operate the Aqsa Al-Furat office laptop (AqsaOffice program) from a session with bot/bridge.py pc commands — files, archive, PDF conversion, printing, tender factory, office tools, remote update. Use when a task needs the office laptop, its Drive archive (G:), printing, or building files there.
---

# لابتوب المكتب

يحتاج `PC_KEY` بالبيئة (تحقق: `env | grep -c PC_KEY`). كل الأوامر: `cd bot && python3 bridge.py pc <أمر>`.

الأوامر تمشي بمهام AQSA LIVE موقّعة (`laptop_command` بـ D1، من 2026-10-23)، مو الطابور القديم. إذا رجع `LEGACY_KV_QUEUE_DISABLED`: يعني `laptop_command` مو مضاف لـ `AQSA_DEVICE_OPS` بالوسيط، أو اللابتوب بعده قبل 2.0. گول لحارث، لا تحاول تفعّل الطابور القديم.

- 🟢 مباشرة: `roots`، `ls <مسار>`، `find <مسار> <نمط>`، `get <مسار> [محلي]`، `put <محلي> <مسار>`، `mkdir`، `copy`، `pdf <ملف>`، `print <مسار>`، `tender <طلب.xlsx>` (المصنع والأدوات)، `office <أمر> ...`، `status`، `printers`، `log`، `zip`.
- 🟡 بموافقة حارث بالتلغرام: `install`، `update`، `screenshot`، `open_url`، `default_printer`، `clear_queue`، `close_word`، `wake_time`.
- الأرشيف: `G:\My Drive\أرشيف شركة أقصى الفرات\`. مجلد المصنع: `C:\Users\SK.4.2\Documents\مصنع المناقصات`. مجلد الطباعة: `C:\Users\SK.4.2\Desktop\للطباعة` (أي ملف ينحط بيه ينطبع وينتقل لـ «انطبع» أو «ما انطبع»).
- الصوت (1.8): بالموقع قسم «🎙️ تحچي باللابتوب» (دوس وامسك) + أزرار علّي/نزّل/سكّت. الأوامر: `voice` (ملف wav يشتغل بالسماعات، باتجاه واحد)، `volup|voldown|volmute` (مفاتيح وسائط). **ماكو استماع من مايك اللابتوب أبداً.**
- مجلد الصوت: `C:\Users\SK.4.2\Documents\مصنع المناقصات\للصوت`: أي `.wav` ينحط بيه بـ `pc put` يشتغل بالسماعات وينتقل لـ «انشغل» (1.7). الصوت العربي يتولّد بالجلسة (Google TTS + ffmpeg)، مثال `bot/laptop/sounds/ترحيب المدير.wav`.
- الطباعة PDF تحتاج SumatraPDF (`pc install sumatra`). بدونه البرنامج يرجّع «ما انطبع» بسبب واضح.
- **أمر وحد بالمرة**: الأوامر تتكدس واللابتوب ينفذها وحدة وحدة (ممكن دقيقتين). لا تسوي `find` على مجلدات كبيرة.
- حارث أحياناً يگول «عوف اللابتوب»: وكف أوامر اللابتوب بهذاك الشغل.
- السحب بـ `get` يمر للجلسة مباشرة بدون ما يدخل المحادثة: أرخص من موصّل الدرايف للملفات الكبيرة.
- تحديث البرنامج: عدّل `bot/laptop`، زيد `bot/laptop/VERSION`، ثم `pc update --notes "..."` (يحتاج `UPDATE_KEY`)، وحارث يوافق ✅.
- ممنوع: تشغيل أوامر عشوائية أو التحكم بكروم المسجّل دخوله (مقصود للأمان، لا تبنيه).
