# READ-ONLY review of Agent 4 AI orchestration — provisional

**Scope limitation:** الأرشيف المرفوع ما بيه folder أو commit معلَّم صراحة Agent 4. راجعت أقرب طبقة موجودة: `bot/cloudflare/aqsa-executor/{executor.mjs,intents.mjs,budgeted-ai.mjs,policy.mjs,routes.mjs,d1-store.mjs}` و `bot/cloudflare/aqsa-integration/{service.mjs,session.mjs,worker.mjs}`. هاي مراجعة static للمصدر المتاح، **مو مصادقة على Agent 4 الفعلي**. ما تغيّر أي ملف من هذي الطبقات.

## Findings حسب الأولوية
1. **High / ACL cross-company review:** `executor.mjs::job()` يسمح لصاحب دور `owner` يشوف أي job إذا يعرف `jobId` بدون شرط تطابق `row.companyId`، مع أن job row لا يبدو يحفظ companyId. الدور ضمن الشركة يحتاج فصل الشركات المدعومة والتأكد من السياسة المقصودة. Agent 5 يراجع هذا قبل fanout.
2. **High / forged completion semantics:** `memory-store.mjs` و `d1-store.mjs::complete()` يسمحان لـ`mock_noop` يدخل state=`completed` كتجربة؛ لذا status `completed` وحده مو إثبات إن مستند انطبع أو مهمة حقيقية تمّت. `validateResult()` يسمح نتائج mock الاختبارية. Adapter Agent 3 يمنع `mock_noop` ويحتاج receipt + ACK مخزّن.
3. **High / tender truth:** `aqsa-integration/worker.mjs::cachedTenderPorts()` يرجع `validation_status:'unverified'` حتى لو الرابط رسمي. لا تولّد إشعار `new_tender` أو opportunity موثقة قبل source verification.
4. **Medium / LLM permissions:** `intents.mjs::safeAiIntent()` يجيز ضمن قائمة intent أسماء مثل `request_print` و`enter_tender`؛ التنفيذ يعتمد على `policy.mjs` و`handleIntent()` وstep-up approval. أعد اختبار كل mutation path مع مدخلات LLM فاسدة حتى ما يتحول اقتراح الـAI إلى تنفيذ بدون موافقة. القبول الأولي للـintent ما هو موافقة.
5. **Medium / privacy and AI-cost:** `executor.mjs::turn()` يرسل نص الطلب إلى `ports.classifyWithAI()` إذا parsing المحلي رجّع unknown وadapter عليه `aqsaBudgeted===true`. `budgeted-ai.mjs` يحجز ميزانية ويشترط إعداد أسعار، وهذه حماية جيدة؛ لكن يلزم تحقق من سياسة مزوّد الـAI، مدة الاحتفاظ بالنص، الحد الشهري، التكاليف عند timeout، وتدقيق الاستخدام الفعلي. Notification engine ما يطلب أي AI invocation.
6. **Medium / failure reconciliation:** `budgeted-ai.mjs` يحفظ خطأ المزوّد حتى لو ما تتوفر usage details، والـstore يحفظ job uncertainty في حالات lease expiry؛ لكن الإشعار ما لازم يتعامل مع `queued`, `running`, `uncertain` كـ`completed`. كل endpoint خارجي يحتاج audit of delivered vs ambiguous.
7. **Positive controls:** `routes.mjs` يتحقق من session + CSRF للعمليات الإنسانية، ومن HMAC+nonce+timestamp لرسائل laptop؛ `policy.mjs` يشترط fresh step-up للقرارات الحساسة؛ `d1-store.mjs` يحفظ CAS job and audit; `safeAiIntent()` يقيّد شكل params وintents. القيود لازم تبقى بعد التكامل.

## Verification and changes
- Static read-only inspection and existing source cross-check فقط، **ما تم تغيير Agent 4**.
- لم أتحقق من deployment secrets ولا مصاريف AI الفعلية ولا vendor privacy ولا هويات الحسابين في الإنتاج.
- اقرأ Agent 4 الحقيقي على commit المشترك، إذا توفر، وأعد المراجعة وفقه قبل الدمج.
