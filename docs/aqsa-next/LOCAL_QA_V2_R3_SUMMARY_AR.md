# سجل فحص سُهيل V2 + R3 — محلي فقط

**البيئة:** Node `v22.16.0` / Linux غير إنتاجية، بتاريخ 2026-10-21.

| الأمر | رمز الخروج | النتيجة |
|---|---:|---|
| `npm run build` | 0 | توليد `bot/single/worker.js` وملف Apps Script؛ نجاح |
| `npm run check` | 0 | **271 اختباراً: 250 ناجح، 0 فاشل، 21 متخطّى**؛ شمل فحوص Python |
| `npm run test:integration` | 0 | **62 ناجح، 0 فاشل** (جزء من 250 الأساسية، لا تُجمع مرتين) |
| `node --check bot/cloudflare/suhail-app/src/app.mjs` | 0 | Syntax صحيح |

**التخطيات:** 4 اختبارات PowerShell لغياب `pwsh`، و17 اختبار متصفح لغياب إعداد Playwright/Chromium.

## تفاصيل الاختبارات المتخطّاة
- ok 156 - PowerShell adapter: read-only status and an unnumbered draft through the real factory # SKIP pwsh not installed (set AQSA_PWSH)
- ok 157 - PowerShell adapter: network drops after execution → receipt keeps the result and it is delivered later # SKIP pwsh not installed (set AQSA_PWSH)
- ok 158 - PowerShell adapter: crash during execution is reported uncertain, never re-run; duplicate offer refused # SKIP pwsh not installed (set AQSA_PWSH)
- ok 159 - PowerShell adapter: wrong device key and unknown operations are refused # SKIP pwsh not installed (set AQSA_PWSH)
- ok 172 - director: Hussein lands on Suhail over the slow tender display, no menus, no 3D # SKIP set AQSA_PLAYWRIGHT and AQSA_CHROMIUM to run the browser check
- ok 173 - director: after the conversation the screen returns to the tenders by itself # SKIP set AQSA_PLAYWRIGHT and AQSA_CHROMIUM to run the browser check
- ok 174 - Harith: one app — Suhail page, real laptop job cycle (mock device), offline laptop, optional 3D office # SKIP set AQSA_PLAYWRIGHT and AQSA_CHROMIUM to run the browser check
- ok 175 - laptop off: the job is shown as waiting/offline, never as done # SKIP set AQSA_PLAYWRIGHT and AQSA_CHROMIUM to run the browser check
- ok 176 - browser: typed Iraqi commands show results, gaps and the decision rule # SKIP set AQSA_PLAYWRIGHT and AQSA_CHROMIUM to run the browser check
- ok 177 - browser: simulated voice turn → mock laptop job → confirmed result; cancel, interrupt, mic denied # SKIP set AQSA_PLAYWRIGHT and AQSA_CHROMIUM to run the browser check
- ok 178 - browser: offline shows an error, logout locks and the server session is gone # SKIP set AQSA_PLAYWRIGHT and AQSA_CHROMIUM to run the browser check
- ok 179 - browser: screen locks itself at session expiry even with the network down; ?light=1 and phone width # SKIP set AQSA_PLAYWRIGHT and AQSA_CHROMIUM to run the browser check
- ok 180 - AQSA ONE browser: typed exact sequence renders second tender and analysis # SKIP set AQSA_PLAYWRIGHT and AQSA_CHROMIUM
- ok 181 - AQSA ONE browser: simulated mic exact sequence renders second tender and analysis # SKIP set AQSA_PLAYWRIGHT and AQSA_CHROMIUM
- ok 182 - AQSA ONE browser: refresh and visibility preserve active order; click synchronizes analysis # SKIP set AQSA_PLAYWRIGHT and AQSA_CHROMIUM
- ok 183 - AQSA ONE browser: forged display instructions are rejected and voice approval creates no jobs # SKIP set AQSA_PLAYWRIGHT and AQSA_CHROMIUM
- ok 184 - AQSA ONE browser: authenticated unsafe action is refused and director remains read-only # SKIP set AQSA_PLAYWRIGHT and AQSA_CHROMIUM
- ok 185 - AQSA ONE browser: new simulated recognition supersedes a delayed prior response # SKIP set AQSA_PLAYWRIGHT and AQSA_CHROMIUM
- ok 186 - AQSA ONE browser: desktop and phone fit viewport through results and detail # SKIP set AQSA_PLAYWRIGHT and AQSA_CHROMIUM
- ok 187 - AQSA ONE browser: abandoning a committed but unseen search resets ordinal context # SKIP set AQSA_PLAYWRIGHT and AQSA_CHROMIUM
- ok 188 - AQSA ONE browser: committed search with lost response clears context and retains running job # SKIP set AQSA_PLAYWRIGHT and AQSA_CHROMIUM

## قيود الشهادة
لا توجد هنا تجربة تشغيل جهاز Windows حقيقي أو Cloudflare D1/KV/DO فعلي، ولا اختبار طباعة حقيقية أو دفع أو خدمات AI مدفوعة. نجاح اختبار محلي لا يساوي إطلاقاً آمناً.
أثناء `build/check` ظهرت رسائل `artifact_tool` أثناء تسخين مكتبة جداول بيئة Python، لكنها لم تفشل الأوامر (رموز الخروج = 0)؛ تستحق تحققاً بالـCI النظيفة.
