# AQSA LIVE — عقد دمج الأمن والمصادقة

## مدخلات البوابة

```js
import { createApprovalGate } from './aqsa_live_security/src/approval-gate.mjs';

const gate = createApprovalGate({
  db: /* ONLY a reviewed development D1 binding */,
  verifySession: async requestContext => {
    // REQUIRED: use CURRENT verified server-side auth/session middleware.
    // Return { verified:true,userId:<stable id>,role:'owner'|'director',
    //          stepUpVerified:true|false,stepUpAt:<unix seconds> }
    // Never trust headers/body/voice alone. Fail closed when missing.
    throw new Error('AUTH_ADAPTER_NOT_IMPLEMENTED');
  },
  verifyService: async requestContext => {
    // REQUIRED: internal backend identity, no preview token.
    // Return {verified:true,serviceId:'aqsa_internal_dispatcher'}.
    throw new Error('SERVICE_ADAPTER_NOT_IMPLEMENTED');
  },
  verifyMockAgent: async requestContext => {
    // REQUIRED: verified DEV-ONLY mock device identity.
    // Return {verified:true,agentId:<allowlisted ID>,
    //         capability:'mock_noop_only'}.
    throw new Error('AGENT_AUTH_NOT_IMPLEMENTED');
  }
});
```

الـ `context` يجب يكون request object ينتقل *فقط* داخل Worker. بيانات role وuserId وstep-up **لا تُقبل من المتصفح ولا من LLM**. أي routes مستقبلية تحتاج CSRF مناسب لجلسات المتصفح، Origin verification، HTTPS، rate limits وsession expiration. لا تُصدّر `verifySession` الوهمي من الاختبارات إلى Worker.

## API الداخلي

| الدالة | الجهة المصادق عليها | ماذا تفعل | ما الذي لا تفعله |
| --- | --- | --- | --- |
| `requestApproval` | مستخدم owner/director | طلب مع hash وTTL وrequestKey | لا تعطي الموافقة بنفسها |
| `approve`/`reject` | مستخدم + step-up خلال 5 دقائق | حالة موافقة D1 ذرية | لا تطبع أو ترسل |
| `revoke` | مستخدم + step-up | يلغي قبل الإرسال للطابور فقط | لا يلغي jobs سبق إرسالها |
| `enqueueNoop` | خدمة backend موثقة | INSERT UNIQUE من موافقة mock_noop فقط | لا ينشئ أي نوع أعمال |
| `leaseNoop`/`completeNoop` | agent mock مصادق ومحدد | استلام noop ونتيجته مع lease token | لا يشغل Windows أو PowerShell |
| `failExpiredApprovals`/`failExhausted` | backend | حفظ فشل منضبط | لا تلمس وظائف حية |
| `readApproval`/`readJob` | مستخدم جلسة موثقة | معلومات محدودة بحسب الدور | لا تسلّم payload السري |

**هام:** السماح بإنشاء سجل `print_document` للمراجعة لا يمنح إمكانية dispatch. تنها `mock_noop` يمكن أن يصبح job في هذه الإضافة. أي أعمال رسمية مستقبلية تحتاج سياسة منفصلة وتجارب ودعم dedup للأثر على Windows.

## atomicity وD1

وجود `aqsa_sec_noop_outbox` للتجارب المعزولة فقط، **مو بديل عن D1 jobs الموجود بالتسليم، ومو دعوة إلى إنشاء طابور إنتاج ثانٍ**. عند ظهور المصدر الفعلي، انقل شروط الموافقة للمسار الحالي بدلاً من مضاعفة مسارات الوظائف.

`UPDATE ... WHERE status ... RETURNING` يطبق claim/approval بصورة CAS؛ `INSERT OR IGNORE ... SELECT` + UNIQUE approvalId تمنع أكثر من noop job لنفس الموافقة. Triggers تجعل audit متزامناً مع تغيير السجل داخل SQLite. لكن يجب اختبار توافق SQL مع **Wrangler D1 المحلي** وعدم نشر migration قبل مراجعة صاحب الصلاحية. لا يوجد ضمان exactly-once لتأثيرات Windows.

## سلامة المحتوى

بصمة SHA-256 على `{protocolVersion, action, targetRef, payload}` بترتيب مفاتيح ثابت، تكشف اختلاف المدخلات المصرح بها؛ **ليست توقيعاً رقمياً ولا شهادة مصدر ولا إثباتاً أن price/CSV صحيح**. توقيع المستخدم يُثبت عبر session + step-up + audit، وليس بالـhash وحده.

## حدود كلام AQSA LIVE

- pending: «الطلب بانتظار الموافقة».
- approved: «تمت الموافقة، بعدنا ما بدأنا تنفيذ».
- queued: «انضاف الطلب للطابور التجريبي».
- leased: «العامل التجريبي استلم الطلب».
- done (noop): «اكتمل اختبار الاتصال فقط، ما نفذنا ملف أو طباعة».
- failed: «فشل الاختبار؛ شوف التفاصيل الفنية المصرح بها».
- لا تبني رسالة "تمت طباعة الكتاب" من `done` لهذا المخطط.


## عقد وحدات القراءة والمصاريف الجديدة

القراءة عبر `createReadOnlyLive({verifySession,source,sessionStore,clock})`.
الحزمة **لا توفّر HTTP handler**. يقدّم الـWorker مكوّن المصادقة الحالي:
`source.listTenders(verifiedIdentity) → {records,capturedAt,sourceLabel}`،
`source.getCompanyCapabilities(verifiedIdentity)` و
`source.getAuthorizedJobStatus(verifiedIdentity,jobId)` (اختياري، noop فقط).
`sessionStore.load(key)`/`save(key,object)` يستخدم مخزن server-side مع TTL مفضل؛
المفتاح مشتق من userId موثوق. `selectedTenderId` لا يدخل من المتصفح.
الواجهة تعرض `items.title` كنص (`textContent`)، لا HTML.

الحسبة: `createUsageLedger({db,verifyService,clock})` وتكوين الفترة مسبقًا داخل D1
معتمد. التدفق المنطقي `reserve` → `start` → استدعاء مزوّد مصادق عليه من الخادم →
`report`. لا يُرسل الاستدعاء إلا للـ `reserve` الجديد المسموح وغير المعاد ولـ
`start` الأول، وبموازنة أسعار مؤكدة. الفشل بعد `start` يبقى محجوزًا ولا يُحذف
تلقائياً لأن فاتورة المزوّد قد تتأخر. `reported` تقدير من التطبيق وليس فاتورة.
