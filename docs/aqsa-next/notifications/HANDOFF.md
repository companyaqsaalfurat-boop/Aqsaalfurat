# SUHAIL Notifications V2 — Handoff (Agent 3)

**الحالة:** منفّذ محلياً كـ backend مستقل، غير مربوط بإنتاج، وغير منشور. 21 تشرين الأول 2026.

## حدود الإنجاز
- المحرك بـ `bot/cloudflare/suhail-notifications/src/`: 15 حدث typed، أوقات `Asia/Baghdad`، منع تكرار، inbox فردي، read/unread، ترشيح، retries و delivery status، صوت آمن.
- `D1NotificationStore` قاعدة مستديمة موصى بها بالإنتاج **بعد مراجعة الهجرة**. `MemoryNotificationStore` للاختبار فقط.
- REST adapter `createSuhailNotificationApi()` مستقل، ما مضاف لمسارات الإنتاج أو مدير الواجهة.
- Telegram adapter يستعمل **بنية البوت الموجود** عبر `sendViaExistingBot` ويرفض أي `chat_id` من payload المتصفح؛ لا Bot token ولا بوت ثانٍ.
- Web Push: browser client، service worker، اشتراك صريح، مفتاح VAPID عام بالمتصفح، مزود إرسال VAPID موجود بالخادم فقط عند التفعيل. غير مفعّل فعلياً.
- `getSuhailAudioAlerts()` يرجع رسائل مبهمة مع mute وquiet hours حسب بغداد ويتطلب جلسة مفوّضة.
- **ماكو AI calls بالإشعارات**؛ الصياغة قوالب عربية فقط.

## ربط Integrator — خطوات آمنة
1. تثبيت المشروع على الـBASE_SHA المشترك داخل worktree مستقل باسم `feature/suhail-notifications-v2` بعد مراجعة ملفات patch. **المرفوع ZIP بلا Git metadata، ولذلك هذا التسليم لا يدّعي BASE_SHA أو PR على GitHub.**
2. التحقق من D1 schema الفعلي، اعتماد نسخة هجرة مستقلة عن ملف `migrations/0001_suhail_notifications_REVIEW_ONLY.sql`. خذ backup وجرّب staging أولاً. لا تستخدم الذاكرة للإنتاج.
3. هيّئ `new D1NotificationStore(env.AQSA_LIVE_DB)` و `createSuhailNotificationEngine({store,resolveVerifiedRecord,now:()=>Date.now(),importance:{governorates:[...],sectors:[...]}})`؛ governorates/sectors من إعدادات معتمدة للشركة، مو من النصوص المتولدة بالـAI.
4. الـ`resolveVerifiedRecord(type,subjectId)` لازم يكون backend-only ويقرأ السجل المعتمد مباشرة ويثبت الحالة، النسخة revision، جهة المصدر، الشركة والصلاحيات، ويرجع `VerifiedEventRecord` من `src/index.d.ts`. **لا تقبل `recipients` أو `source` من browser/AI.** وقت verifiedAt بالميلي ثانية، ولا تعتبر بيانات cache `validation_status:unverified` رسمية أو جاهزة لتنبيه 'مناقصة موثّقة'.
5. انشر الحدث **بعد commit المصدر الناجح فقط**. مثال Agent 5 بعد `store.complete/ack`:
   ```js
   import {createExecutorJobResolver,notifyJobTransition} from './suhail-notifications/src/index.mjs';
   const resolveVerifiedRecord=createExecutorJobResolver({
     executorStore,resolveCompanyForUser,resolveJobRecipients,now:()=>Date.now()
   });
   // later, after canonical write:
   await notifyJobTransition({engine,job:committedJob});
   ```
   لازم `resolveCompanyForUser` و `resolveJobRecipients` يستندان إلى جلسات وتفويضات الشركة الحقيقية. No `mock_noop` completion alerts.
6. مرّر `auth.verify` الموجود إلى `createSuhailNotificationApi({engine,verifySession:auth.verify})`. Agent 5 يركّب `.fetch(req)` فقط تحت prefix `/api/aqsa/v1/suhail/notifications` ضمن نفس service بعد التحقق من `AQSA_LIVE_ENABLED`. **ماكو bypass لقرارات الموافقة ولا تغييرات مشتركة هنا.**
7. خطط event scheduler لحالات closing/offline/error بعد التحقق من بيانات المصدر. `closing` يتجدد عند عبور 7/3/1/0 أيام، عبر event ID deterministic؛ افحص deadlines بتوقيت بغداد؛ عند انتهاء bucket لا تكرر.
8. بعد تعيين dispatcher الوحيد، فعّل Telegram على قنوات البوت القائم فقط. لا تبقّي مسار قديم يُرسل نفس الحدث بالتوازي خارج سجل SUHAIL؛ لازم Agent 5 يعمل route/dedup audit. عند نجاح إرسال فعلي يجب Telegram API يرجع `ok:true` و `message_id`، مو مجرد HTTP 200.
9. فعّل Web Push **اختيارياً** بعد إضافة VAPID keys عبر secrets server-side، ربط مزود Web Push متوافق VAPID (Web Crypto/Web Push encryption)، وتقديم `browser/suhail-notifications-sw.js` عبر HTTPS على `/suhail-notifications-sw.js` نفس المنشأ، وبنطاق تحكم `/suhail-app/` فقط. ملف `browser/client.mjs` ينادي `optInSuhailPush` من user click فقط، `revokeSuhailPush` للإلغاء. ماكو credentials ضمن repository أو API. بعض متصفحات iOS تتطلب PWA مثبّتة للـpush، وpermission denial / unsupported يمنع الاشتراك.
10. لا يتم تنفيذ approve/reject عبر الإشعارات؛ الروابط تفتح لوحة النظام فقط مع الجلسة المعتادة.

## REST routes (تُركّب عند التكامل، مو موجودة بالإنتاج)
- `GET /api/aqsa/v1/suhail/notifications?type=&unread=1&after=<ms>&limit=30` → `{items,poll_after_ms:30000}`.
- `GET .../unread-count` → `{unread:n}`.
- `POST .../<event_id>/read` (session+CSRF+Origin verified) → `{read:true}`.
- `GET /.../preferences`, `PATCH /.../preferences` with `{telegram,push,audio,mute,quietStart,quietEnd}`.
- `POST /.../push-subscriptions` with `{subscription,permission:'granted'}`؛ `DELETE /.../push-subscriptions/<id>`.
- Poll 30 seconds or slower, suspend when backgrounded; `after` timestamp can miss equal-ms events so use overlap/de-dup and periodical full latest feed. A future cursor-based listing is suggested for heavy backfills.

## Delivery contract and failure semantics
- `pending→sending→sent` only on provider receipt.
- Telegram 429 and Push 429: definitive rejection, retryable with exponential wait, max 5.
- 4xx unrecoverable: failed; Push 404/410: revoke subscription.
- Network errors, unknown provider response, provider 5xx, worker crash during provider request → **uncertain**, **no blind retry** (avoid double notifications). Run `store.reconcileExpiredLeases(Date.now())` from scheduled worker; administrative review needed to determine if resent.
- D1 `claimDelivery` uses atomic SQLite CAS. Payloads never store bot token; subscriptions never appear in feed.
- In-app notifications survive offline users. No device/browser login can disclose owner-only events to manager.
- The generic speech adapter returns only 'عندك إشعار عمل...' and requires active verified session; a shared device MUST be opt-in. Quiet hours are local Baghdad 24h strings, including overnight windows.
- Company-specific privacy roles: `owner` and `director` verified from backend; `owner` classification cannot target `director`; `sensitive` text stays generic in outbound channels; any explicit manager access is resolved by trusted ACL from source.

## Existing source compatibility
- Executor `bot/cloudflare/aqsa-executor/{routes,executor,d1-store,policy}.mjs`, session `bot/cloudflare/aqsa-integration/session.mjs`.
- Existing legacy Telegram transport: `bot/apps-script/Telegram.gs` → `send_(chatId,text)`. Keep existing bot; supply a trusted server-side bridge, no open endpoint.
- Real tender feed `cachedTenderPorts` in `bot/cloudflare/aqsa-integration/worker.mjs` currently sets `validation_status:'unverified'`. Requires authoritative validation prior to new-tender alerts.

## Tests
```sh
cd bot/cloudflare/suhail-notifications
node --test test/*.test.mjs
```
اختبارات وحدة الإشعارات 22/22 وExecutor الحالي 45/45 على Node 22 محلياً. Uses Node 22 `node:sqlite` only for SQLite compatibility tests. All mocked provider calls; no Telegram/PUSH live messages, no chargeable AI and no production activity.

## Pending acceptance blockers
- Actual shared Git `BASE_SHA` / remote worktree / PR inaccessible in supplied ZIP; needs Agent 5/maintainer to cherry-pick patch to correct baseline.
- Production migrations, handler wiring and final recipient/Telegram chat ACL mapping are deliberately not applied here.
- VAPID/Push provider not provisioned; browser push not activated.
- Verify production browser compatibility, old Telegram duplicate routes, real laptop proof, external service errors, observability and on-call before enabling.
