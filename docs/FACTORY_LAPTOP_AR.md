# لابتوب حارث (المصنع) بسُهيل

سُهيل والبوت وClaude يدزون أوامر للابتوب حارث مثل ما يدزون للابتوب المكتب، بس كل لابتوب إله شغله:

| | لابتوب المكتب (`office-laptop`) | لابتوب حارث (`harith-laptop`) |
| --- | --- | --- |
| البرنامج | AqsaOffice (agent.ps1) | `bot/laptop/factory/factory_agent.py` |
| الشغل | الطباعة (بعد «✅ اطبعه»)، الحالة | دراسة وبناء المناقصات، الجزء الرابع، تعديل الكتب، الملفات جوّا My Drive |
| الحساس (✅ بالتلغرام) | install، update، ... | البناء الرسمي (يحجز أرقام)، تنصيب برنامج من القائمة، تحديث الكود |
| ماكو | — | طباعة، أمر حر |

## شلون يشتغل
- نفس مهام `laptop_command` الموقّعة بـ D1، بس ويه `params.target='factory'`. لابتوب المكتب ما يسحبها، ولابتوب حارث ما يسحب غيرها (`d1-store.claim` بـ target، و`executor.claimForDevice` بالدور).
- الأوامر الثابتة: `FACTORY_COMMANDS` بـ `aqsa-executor/validation.mjs`. الوسيط: `/pc/cmd` و`/office/pc` ويه `target:"factory"` (رمز المكتب لحارث بس؛ رمز المدير مرفوض).
- المفاتيح بالوسيط: `AQSA_FACTORY_DEVICE_ID` (متغير) و`AQSA_FACTORY_DEVICE_SECRET` (Secret). لازم يختلف عن مفتاح المكتب وعن كل الرموز الثانية، وإلا الجهاز ما ينربط.
- البرنامج يوقّع كل طلب (HMAC، نفس agent.ps1)، والمفتاح محفوظ بـ DPAPI لحساب ويندوز. أي أمر إله أثر وانقطع بالنص يتبلّغ «غير مؤكد» وما ينعاد لحاله.

## التحديث التلقائي
إذا البرنامج يشتغل من نسخة المستودع (git، فرع main)، كل 6 ساعات يسوي `git pull --ff-only` لحاله، وإذا تغيّر كود `bot/laptop/factory` يعيد تشغيل نفسه. ما يكتب فوق تعديل محلي بالكود، وما يشتغل على فرع غير main. نسخة الـ zip ما تتحدث لحالها، فالأحسن التنصيب من المستودع. الفحص: `tests/test_factory_agent_update.py`.

## التنصيب (مرة وحدة بلابتوب حارث)
1. `git pull` بالمستودع (نسخة المستودع، مو الـ zip، حتى التحديث التلقائي يشتغل).
2. دبل كلك على `bot\laptop\لابتوب حارث - تنصيب.cmd`: ينصّب المكتبات، ويسوي مفتاح الجهاز ويطبعه، ويخلي البرنامج يشتغل ويه تسجيل الدخول.
3. بـ Cloudflare ← aqsa-bot ← Settings ← Variables: ضيف `AQSA_FACTORY_DEVICE_ID` = `harith-laptop`، وSecret `AQSA_FACTORY_DEVICE_SECRET` = المفتاح اللي طلع. لا تلصقه بأي محادثة.
4. تأكد: `python3 bot/bridge.py fx status`.

## من وين تستعمله
- سُهيل: «مركز الملفات» ← «ادرس مناقصة» (`/suhail-app/study.html`) و«عدّل كتاب» (`/suhail-app/edit.html`، صار يروح للابتوب حارث).
- Claude: `bridge.py fx study|build|official|part4|office|ls|get|put|install|sync_code`.
- بدون إنترنت على نفس اللابتوب: `عدّل الكتب.cmd` (صفحة محلية) و`tender_engine.py`.

## المفحوص
- `tests/factory-device.test.mjs` (7): التوجيه بين الجهازين، الملف المرفوع، الموافقة بالتلغرام، رفض الطباعة، المفاتيح الناقصة أو المكررة، ورمز المدير.
- `tests/factory-agent-e2e.test.mjs`: `factory_agent.py` الحقيقي ويه الوسيط الحقيقي عبر HTTP: setup، قائمة ملفات، دراسة PDF مرفوع، تعديل كتاب بنسخة جديدة، ورفض مسار برّا My Drive.
- `tests/suhail-study-browser.test.mjs`: Chromium بشاشة موبايل على صفحة «ادرس مناقصة» بنفس CSP الوسيط.

## مو مختبر
- ويندوز الحقيقي (DPAPI، المهمة المجدولة، winget، Word). المجرّب على Linux.
