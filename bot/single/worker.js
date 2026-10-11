/**
 * وسيط Cloudflare لبوت أقصى الفرات.
 *
 * تلغرام يرسل الرسالة هنا، فنرد عليه فوراً بـ 200 (حتى ما يشوف تحويل 302 مال Google)،
 * ونحوّل نفس الرسالة لسكربت Apps Script بالخلفية.
 *
 * وبنفس الوسيط المكتب الافتراضي:
 *   GET  /office         صفحة المكتب (من office.html)
 *   POST /office/cmd     أمر من المكتب، ينرسل رسالة لصاحب البوت بتلغرام
 *   GET  /office/api     حالة اللابتوب + آخر الأوامر والنتائج (هيدر X-Office-Pin)
 *   POST /office/upload  ملف للطباعة (printfile) أو طلب مناقصة xlsx (tender) من الموقع (صغير، base64)
 *   POST /office/part    ?id=f..&n=0..  قطعة من ملف كبير (بايتات خام، لحد 20 ميغا للقطعة)
 *   POST /office/commit  {cmd, name, id, parts, size}  يكمّل الملف المقطّع ويحطه بالطابور (لحد 150 ميغا)
 *   GET  /office/data    ?what=tenders|requests  من جدول البوت (يحتاج API_KEY بالوسيط، للقراءة بس)
 *                        ?what=itp  كل المناقصات المفتوحة بمنصة itp.iq للمحافظات الخمس (بدون Claude ولا توكنز)
 *   الرمز الغلط 10 مرات من نفس الجهاز يقفل الدخول ربع ساعة.
 *
 * متغيرات الـ Worker (Settings → Variables and Secrets):
 *   GAS_URL     رابط الـ Web app مال Apps Script (ينتهي بـ /exec)
 *   TG_SECRET   نفس قيمة TG_SECRET بـ Script Properties (نوعه Secret)
 *   TG_TOKEN    رمز البوت، نفس TELEGRAM_TOKEN (نوعه Secret) — للمكتب بس
 *   OWNER_ID    رقم صاحب البوت بتلغرام — للمكتب بس
 *   OFFICE_PIN  رمز يكتبه حارث بالمكتب أول مرة (نوعه Secret) — للمكتب بس. صاحب الرمز يشوف كلشي
 *   MANAGER_PIN (اختياري، Secret) رمز ثاني للمدير: يشوف المناقصات بس (المنصة والمنتقاة)، ولا شي غيرها
 *   OFFICE_KV   ربط KV namespace (Bindings) — طابور أوامر برنامج اللابتوب
 *   API_KEY     (اختياري، Secret) نفس API_KEY بـ Script Properties — حتى الموقع يعرض المناقصات والطلبات
 *
 * Cron Trigger (Settings → Triggers → Cron Triggers): كل 5 دقايق (اختار Every 5 minutes)
 *   كل نص ساعة يسحب المناقصات المفتوحة من منصة الإعلانات الموحدة itp.iq، ويصنّفها بالمحافظة،
 *   ويخزنها بـ KV للموقع. المناقصات الجديدة بالمحافظات الخمس توصل لصاحب البوت برسالة وحدة
 *   (ITP_ALERTS = 0 بالمتغيرات يطفيها).
 *   كل 5 دقايق يفحص: إذا اللابتوب ما دز نبضة 10 دقايق، رسالة «🔴 انقطع» لصاحب البوت (مرة وحدة)،
 *   ولما يرجع يدز نبضة، رسالة «🟢 رجع».
 *
 * برنامج اللابتوب (bot/laptop) يسأل كل كم ثانية:
 *   GET  /office/poll    يرجّع الأوامر الجديدة ويفرّغ الطابور (هيدر X-Office-Pin)
 *   POST /office/done    نتيجة أمر، تنرسل لصاحب البوت بتلغرام
 *   GET  /office/status  آخر مرة اللابتوب سأل (للمكتب حتى يبين متصل لو لا)
 *   GET  /office/file    ينزّل ملف طباعة دزّه البوت (?id=)
 *
 * البوت (Apps Script) يرسل أوامر للابتوب بنفس الطابور (هيدر X-Bot-Secret = TG_SECRET):
 *   POST /office/push    {cmd, text?, chat?, name?, b64?}  أمر، أو ملف للطباعة (cmd = printfile)
 *   GET  /office/status  نفس الحالة فوك
 *   GET  /office/itp     مناقصات المنصة المخزونة (نفس اللي بالموقع) لزر «📊 مناقصات اليوم» ونشرة الصبح
 *   نتيجة الأمر ترجع لنفس الشخص اللي دزّه بالبوت (chat)، ونسخة لصاحب البوت.
 *   cmd = tender: طلب مناقصة (xlsx) يبنيه مصنع المناقصات باللابتوب. cmd = docs: المستمسكات اللي تنتهي.
 *
 * «إيد Claude» (bot/bridge.py pc ...) — هيدر X-PC-Key = PC_KEY (متغير Secret بالوسيط وبيئة الجلسة):
 *   POST /pc/cmd     {op, args}  → {id}   أوامر ثابتة: roots ls find get put mkdir copy pdf print tender check docs
 *   GET  /pc/result  ?id=        → النتيجة أو {pending:true}
 *   اللابتوب: POST /pc/result {id, ok, data|error}، GET /pc/args?id= (للملفات الكبيرة)
 *
 * مكتبة الأوامر (كلها ثابتة بالبرنامج، ماكو أمر يشغّل كود عشوائي):
 *   🟢 تتنفذ فوراً: roots ls find get put mkdir copy pdf print tender check docs status printers zip log
 *   🟡 تحتاج موافقة صاحب البوت: install default_printer clear_queue close_word screenshot wake_time update
 *      توصله رسالة بالأمر ومدخلاته ويه ✅ نفّذ / ❌ ارفض (pcok:/pcno:، يمسكها الوسيط). الموافقة خلال ساعة.
 *
 * زر «🖨️ اطبع» تحت رسالة اللابتوب (لمّا /office/done بيه print = مسار ملف):
 *   تلغرام يرسل الضغطة (callback pcpr:<tk>) لنفس الوسيط، فنمسكها هنا ونحط أمر طباعة بالطابور.
 *
 * لا تلصق هذا الملف بـ Cloudflare مباشرة: الصق bot/single/worker.js
 * (يتولّد بـ python3 bot/cloudflare/build.py ويكون بيه المكتب).
 */
const OFFICE_HTML = "<!doctype html>\n<html dir=\"rtl\" lang=\"ar\">\n<head>\n<meta charset=\"utf-8\">\n<meta name=\"viewport\" content=\"width=device-width,initial-scale=1,viewport-fit=cover\">\n<meta name=\"theme-color\" content=\"#1d2124\">\n<meta name=\"robots\" content=\"noindex,nofollow\">\n<title>مكتب أقصى الفرات</title>\n<link rel=\"icon\" href=\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Crect width='64' height='64' rx='14' fill='%231d2124'/%3E%3Cpath d='M12 38a20 20 0 0 1 40 0z' fill='%23e9a23b'/%3E%3Cpath d='M6 44c14-6 24 4 52-2v6c-28 6-38-4-52 2z' fill='%2346b3e6'/%3E%3C/svg%3E\">\n<link rel=\"preconnect\" href=\"https://fonts.googleapis.com\">\n<link rel=\"preconnect\" href=\"https://fonts.gstatic.com\" crossorigin>\n<link rel=\"stylesheet\" href=\"https://fonts.googleapis.com/css2?family=IBM+Plex+Sans+Arabic:wght@400;500;600&family=Readex+Pro:wght@500;700&display=swap\">\n<style>\n*{box-sizing:border-box}\nbody{margin:0}\n[hidden]{display:none!important}\n/* لوحة مكتب أقصى الفرات: فحم وذهب وجوز مثل المكتب الحقيقي. فاتح وغامق حسب الجهاز. */\n:root{\n  --bg:#eef0f2; --surface:#ffffff; --raised:#f4f5f6; --line:#dcdfe3;\n  --fg:#1d2124; --muted:#5f6870; --ink:#1d2124; --on-ink:#e9c77e;\n  --gold:#a8792a; --gold-soft:#f6ecd8;\n  --ok:#23845a; --ok-soft:#e3f3ea; --warn:#a86a12; --warn-soft:#fbf0dc; --bad:#b8443a; --bad-soft:#f9e5e2; --info:#2c6fae; --info-soft:#e4eef8;\n  --display:\"Readex Pro\",\"IBM Plex Sans Arabic\",Tahoma,sans-serif;\n  --body:\"IBM Plex Sans Arabic\",Tahoma,\"Segoe UI\",sans-serif;\n  --nav-h:64px;\n  color-scheme:light;\n}\n@media (prefers-color-scheme:dark){\n  :root:not([data-theme=\"light\"]){\n    --bg:#121416; --surface:#1b1e21; --raised:#23272b; --line:#30353a;\n    --fg:#eceef0; --muted:#9aa3ab; --gold:#e0b45e; --gold-soft:#2e2717;\n    --ok:#4cc38a; --ok-soft:#173026; --warn:#e3a646; --warn-soft:#33270f; --bad:#ef7a6e; --bad-soft:#3a1d1a; --info:#6aa8e6; --info-soft:#172a3d;\n    color-scheme:dark;\n  }\n}\n:root[data-theme=\"dark\"]{\n  --bg:#121416; --surface:#1b1e21; --raised:#23272b; --line:#30353a;\n  --fg:#eceef0; --muted:#9aa3ab; --gold:#e0b45e; --gold-soft:#2e2717;\n  --ok:#4cc38a; --ok-soft:#173026; --warn:#e3a646; --warn-soft:#33270f; --bad:#ef7a6e; --bad-soft:#3a1d1a; --info:#6aa8e6; --info-soft:#172a3d;\n  color-scheme:dark;\n}\nhtml,body{min-height:100%}\nbody{background:var(--bg);color:var(--fg);font-family:var(--body);font-size:15px;line-height:1.6;-webkit-tap-highlight-color:transparent}\nbutton,input,select{font:inherit;color:inherit}\na{color:var(--gold)}\n\n/* ---------- top bar ---------- */\n.top{position:sticky;top:0;z-index:20;display:flex;align-items:center;gap:12px;padding:10px 16px;padding-top:max(10px,env(safe-area-inset-top));background:var(--ink);color:#fff}\n.brand{display:flex;align-items:center;gap:10px;min-width:0}\n.brand svg{flex:none}\n.brand b{display:block;font-family:var(--display);font-size:18px;line-height:1.2;color:var(--on-ink)}\n.brand small{display:block;font-size:12px;color:#b9bfc5}\n.pill{display:inline-flex;align-items:center;gap:6px;font-size:12px;font-weight:600;border-radius:999px;padding:3px 10px;background:rgba(255,255,255,.08);color:#e7eaed;white-space:nowrap}\n.pill i{width:8px;height:8px;border-radius:50%;background:#8a9198}\n.pill.on i{background:#4cc38a;box-shadow:0 0 0 3px rgba(76,195,138,.25)}\n.pill.off i{background:#ef7a6e}\n.top .sp{margin-inline-start:auto}\n.clock{color:#c9cdd1;font-variant-numeric:tabular-nums;font-size:13px;white-space:nowrap}\n.iconbtn{background:none;border:1px solid rgba(255,255,255,.18);color:#e7eaed;border-radius:8px;width:34px;height:34px;display:grid;place-items:center;cursor:pointer;flex:none}\n.iconbtn:hover{background:rgba(255,255,255,.08)}\n\n/* ---------- nav ---------- */\n.nav{display:flex;gap:4px;padding:8px 16px;background:var(--surface);border-bottom:1px solid var(--line);position:sticky;top:58px;z-index:15;overflow-x:auto}\n.nav button{position:relative;display:flex;align-items:center;gap:6px;border:0;background:none;padding:8px 14px;border-radius:8px;cursor:pointer;color:var(--muted);font-weight:600;white-space:nowrap}\n.nav button[aria-current=\"page\"]{background:var(--gold-soft);color:var(--fg)}\n.nav button:hover{color:var(--fg)}\n.nav .ic{font-size:17px;line-height:1}\n.nav .badge{min-width:18px;height:18px;padding:0 5px;border-radius:9px;background:var(--bad);color:#fff;font-size:11px;display:inline-grid;place-items:center}\n\n/* ---------- layout ---------- */\nmain{max-width:1180px;margin:0 auto;padding:16px 16px 32px}\n.view{display:flex;flex-direction:column;gap:16px}\n.grid{display:grid;gap:16px;grid-template-columns:repeat(12,1fr)}\n.span-12{grid-column:span 12}.span-8{grid-column:span 8}.span-7{grid-column:span 7}.span-6{grid-column:span 6}.span-5{grid-column:span 5}.span-4{grid-column:span 4}\n@media (max-width:900px){.span-8,.span-7,.span-6,.span-5,.span-4{grid-column:span 12}}\n.card{background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:16px;display:flex;flex-direction:column;gap:12px;min-width:0}\n.card-h{display:flex;align-items:center;gap:8px;flex-wrap:wrap}\n.card-h h2,.card-h h3{margin:0;font-family:var(--display);font-weight:700}\n.card-h h2{font-size:20px}.card-h h3{font-size:16px}\n.card-h .sp{margin-inline-start:auto}\n.eyebrow{font-size:12px;color:var(--gold);font-weight:600;letter-spacing:.02em}\n.muted{color:var(--muted)}\n.small{font-size:13px}\np{margin:0}\n\n/* hero status */\n.hero{display:flex;align-items:center;gap:16px;flex-wrap:wrap}\n.dot{width:46px;height:46px;border-radius:50%;display:grid;place-items:center;font-size:22px;flex:none;background:var(--raised)}\n.dot.on{background:var(--ok-soft)}.dot.off{background:var(--bad-soft)}\n.hero h2{margin:0;font-family:var(--display);font-size:22px}\n.hero .meta{display:flex;gap:6px 14px;flex-wrap:wrap;font-size:13px;color:var(--muted)}\n\n/* stats */\n.stats{display:grid;grid-template-columns:repeat(4,1fr);gap:12px}\n@media (max-width:700px){.stats{grid-template-columns:repeat(2,1fr)}}\n.stat{background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:14px;cursor:pointer;text-align:start}\n.stat:hover{border-color:var(--gold)}\n.stat b{display:block;font-family:var(--display);font-size:28px;line-height:1.1;font-variant-numeric:tabular-nums}\n.stat span{font-size:13px;color:var(--muted)}\n.stat.warn b{color:var(--warn)}.stat.bad b{color:var(--bad)}\n\n/* quick actions */\n.quick{display:grid;grid-template-columns:repeat(3,1fr);gap:10px}\n@media (max-width:520px){.quick{grid-template-columns:repeat(2,1fr)}}\n.qa{display:flex;flex-direction:column;align-items:flex-start;gap:2px;text-align:start;padding:12px;border-radius:10px;border:1px solid var(--line);background:var(--raised);cursor:pointer;text-decoration:none;color:var(--fg)}\n.qa:hover{border-color:var(--gold)}\n.qa .ic{font-size:22px;line-height:1.2}\n.qa b{font-weight:600}\n.qa span{font-size:12px;color:var(--muted)}\n\n/* buttons */\n.actions{display:flex;flex-wrap:wrap;gap:8px}\n.btn{font-weight:600;border-radius:8px;padding:9px 14px;cursor:pointer;border:1px solid var(--line);background:var(--raised);color:var(--fg);text-decoration:none;display:inline-flex;align-items:center;gap:6px;white-space:nowrap}\n.btn.primary{background:var(--ink);border-color:var(--ink);color:var(--on-ink)}\n:root[data-theme=\"dark\"] .btn.primary{background:var(--gold);border-color:var(--gold);color:#1d2124}\n@media (prefers-color-scheme:dark){:root:not([data-theme=\"light\"]) .btn.primary{background:var(--gold);border-color:var(--gold);color:#1d2124}}\n.btn.danger{color:var(--bad)}\n.btn.sm{padding:6px 10px;font-size:13px}\n.btn:hover{filter:brightness(.96)}\n.btn:disabled{opacity:.45;cursor:not-allowed;filter:none}\n:focus-visible{outline:2px solid var(--gold);outline-offset:2px}\n.row{display:flex;gap:8px}\n.row input{flex:1;min-width:0}\ninput[type=text],input[type=search],input[type=password]{font-size:16px;background:var(--surface);border:1px solid var(--line);border-radius:8px;padding:8px 12px}\n\n/* drop zone */\n.drop{border:2px dashed var(--line);border-radius:12px;padding:20px;text-align:center;cursor:pointer;display:flex;flex-direction:column;align-items:center;gap:6px;background:var(--raised)}\n.drop.over{border-color:var(--gold);background:var(--gold-soft)}\n.drop .ic{font-size:30px}\n.uplist{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:6px;font-size:13px}\n.uplist li{display:flex;gap:8px;align-items:center}\n.uplist li span:first-child{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}\n\n/* feed */\n.feed{list-style:none;margin:0;padding:0;display:flex;flex-direction:column}\n.feed li{display:grid;grid-template-columns:auto 1fr auto;gap:10px;padding:9px 0;border-top:1px solid var(--line);align-items:start}\n.feed li:first-child{border-top:0}\n.feed .k{font-size:11px;font-weight:600;border-radius:5px;padding:1px 7px;background:var(--info-soft);color:var(--info);white-space:nowrap;margin-top:2px}\n.feed .k.done{background:var(--ok-soft);color:var(--ok)}\n.feed .x{white-space:pre-wrap;word-break:break-word;font-size:14px}\n.feed time{font-size:12px;color:var(--muted);white-space:nowrap;font-variant-numeric:tabular-nums}\n.empty{color:var(--muted);font-size:14px;padding:8px 0}\n\n/* chips & filters */\n.chips{display:flex;gap:6px;flex-wrap:wrap}\n.chip{border:1px solid var(--line);background:var(--surface);border-radius:999px;padding:5px 12px;cursor:pointer;font-size:13px;font-weight:600;color:var(--muted)}\n.chip[aria-pressed=\"true\"]{background:var(--ink);border-color:var(--ink);color:var(--on-ink)}\n.toolbar{display:flex;gap:8px;flex-wrap:wrap;align-items:center}\n.toolbar input[type=search]{flex:1;min-width:180px}\nlabel.tog{display:inline-flex;align-items:center;gap:6px;font-size:13px;color:var(--muted);cursor:pointer}\n\n/* item cards (tenders, requests) */\n.items{display:grid;grid-template-columns:repeat(auto-fill,minmax(320px,1fr));gap:12px}\n@media (max-width:400px){.items{grid-template-columns:1fr}}\n.item{background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:14px;display:flex;flex-direction:column;gap:8px;min-width:0}\n.item h4{margin:0;font-family:var(--display);font-weight:500;font-size:16px;line-height:1.45}\n.tags{display:flex;gap:6px;flex-wrap:wrap}\n.tag{font-size:12px;border-radius:5px;padding:1px 8px;background:var(--raised);color:var(--muted);border:1px solid var(--line)}\n.tag.gold{background:var(--gold-soft);color:var(--gold);border-color:transparent;font-weight:600}\n.tag.ok{background:var(--ok-soft);color:var(--ok);border-color:transparent;font-weight:600}\n.tag.warn{background:var(--warn-soft);color:var(--warn);border-color:transparent;font-weight:600}\n.tag.bad{background:var(--bad-soft);color:var(--bad);border-color:transparent;font-weight:600}\n.tag.info{background:var(--info-soft);color:var(--info);border-color:transparent;font-weight:600}\ndl.kv{margin:0;display:grid;grid-template-columns:auto 1fr;gap:2px 12px;font-size:13px}\ndl.kv dt{color:var(--muted)}dl.kv dd{margin:0;word-break:break-word}\n.note{font-size:13px;color:var(--muted);white-space:pre-wrap;word-break:break-word}\n.closing{display:flex;justify-content:space-between;align-items:center;gap:8px;border-top:1px solid var(--line);padding-top:8px;margin-top:auto}\n.list-soon{list-style:none;margin:0;padding:0;display:flex;flex-direction:column}\n.list-soon li{display:flex;gap:10px;align-items:center;padding:8px 0;border-top:1px solid var(--line)}\n.list-soon li:first-child{border-top:0}\n.list-soon li span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}\n\n/* gate */\n.gate{max-width:420px;margin:8vh auto 0;text-align:center}\n.gate .card{align-items:stretch;text-align:start}\n\n/* 3D */\n.stage{position:relative;height:min(72vh,720px);min-height:380px;border-radius:12px;overflow:hidden;background:#dfe2e5;border:1px solid var(--line)}\n#c{display:block;width:100%;height:100%;touch-action:none}\n.spot{position:absolute;left:0;top:0;display:flex;align-items:center;gap:6px;font-size:12px;font-weight:600;color:#fff;background:rgba(29,33,36,.82);border:1px solid rgba(233,199,126,.7);border-radius:999px;padding:3px 10px 3px 8px;cursor:pointer;white-space:nowrap}\n.spot::before{content:\"\";width:8px;height:8px;border-radius:50%;background:#e9c77e;animation:ping 1.8s infinite}\n@keyframes ping{0%{box-shadow:0 0 0 0 rgba(233,199,126,.8)}70%{box-shadow:0 0 0 9px rgba(233,199,126,0)}100%{box-shadow:0 0 0 0 rgba(233,199,126,0)}}\n.hint{position:absolute;inset-block-end:12px;inset-inline-end:12px;font-size:12px;color:#fff;background:rgba(29,33,36,.75);padding:6px 10px;border-radius:6px;pointer-events:none;max-width:calc(100% - 24px)}\n.tools{position:absolute;inset-block-start:12px;inset-inline-start:12px;display:flex;gap:8px;flex-wrap:wrap}\n.tool{font-size:13px;font-weight:600;color:#fff;background:rgba(29,33,36,.82);border:1px solid rgba(233,199,126,.6);border-radius:999px;padding:7px 13px;cursor:pointer}\n.tool.on{background:#e9c77e;color:#1d2124;border-color:#e9c77e}\n.loading3d{position:absolute;inset:0;display:grid;place-items:center;color:#5f6870;font-weight:600}\n\n/* toast & dialog */\n.toasts{position:fixed;inset-inline:0;bottom:calc(16px + env(safe-area-inset-bottom));display:flex;flex-direction:column;align-items:center;gap:8px;z-index:50;pointer-events:none;padding:0 16px}\n.toast{background:var(--ink);color:#fff;border-radius:10px;padding:10px 16px;font-weight:600;box-shadow:0 6px 24px rgba(0,0,0,.2);max-width:520px;animation:up .2s ease-out}\n.toast.bad{background:var(--bad)}\n@keyframes up{from{transform:translateY(10px);opacity:0}to{transform:none;opacity:1}}\ndialog{border:1px solid var(--line);border-radius:14px;background:var(--surface);color:var(--fg);padding:20px;max-width:min(420px,calc(100vw - 32px));width:100%}\ndialog::backdrop{background:rgba(0,0,0,.45)}\ndialog h3{margin:0 0 8px;font-family:var(--display)}\ndialog .actions{margin-top:16px;justify-content:flex-end}\n\n.skeleton{height:14px;border-radius:6px;background:linear-gradient(90deg,var(--raised),var(--line),var(--raised));background-size:200% 100%;animation:sh 1.2s infinite}\n@keyframes sh{from{background-position:200% 0}to{background-position:-200% 0}}\n\n/* phone: tabs go to the bottom */\n@media (max-width:760px){\n  .top{padding:10px 16px}\n  .brand small,.clock{display:none}\n  .nav{position:fixed;top:auto;bottom:0;inset-inline:0;border-top:1px solid var(--line);border-bottom:0;justify-content:space-around;padding:6px 4px calc(6px + env(safe-area-inset-bottom));gap:0}\n  .nav button{flex-direction:column;gap:2px;padding:4px 6px;font-size:11px;flex:1}\n  .nav .ic{font-size:20px}\n  .nav .badge{position:absolute;top:0;inset-inline-end:calc(50% - 24px)}\n  main{padding-bottom:calc(var(--nav-h) + 24px + env(safe-area-inset-bottom))}\n  .toasts{bottom:calc(var(--nav-h) + 16px + env(safe-area-inset-bottom))}\n  .stage{height:62svh}\n}\n/* ---------- كل الموقع داخل المكتب 3D (لحارث): الغرفة هي الشاشة، والأقسام لوحات فوكها ---------- */\nbody.o3d .nav{display:none}\nbody.o3d main{max-width:none;padding:0}\nbody.o3d #v-office3d{position:fixed;inset:var(--top-h,58px) 0 0 0;z-index:1;gap:0}\nbody.o3d #v-office3d > p{display:none}\nbody.o3d .stage{height:100%;min-height:0;border-radius:0;border:0}\nbody.o3d .view.panel{position:fixed;z-index:12;top:calc(var(--top-h,58px) + 12px);bottom:12px;inset-inline-end:12px;width:min(820px,calc(100% - 24px));overflow:auto;overscroll-behavior:contain;background:var(--bg);border:1px solid var(--line);border-radius:14px;padding:0 16px 16px;box-shadow:0 18px 50px rgba(0,0,0,.35);animation:panelIn .18s ease-out}\n@keyframes panelIn{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}\n.panel-bar{position:sticky;top:0;z-index:3;display:flex;align-items:center;gap:8px;margin:0 -16px;padding:10px 16px;background:var(--bg);border-bottom:1px solid var(--line)}\n.panel-bar b{font-family:var(--display);font-size:16px}\n.panel-bar .sp{flex:1}\n.dock{position:absolute;inset-block-end:12px;inset-inline-start:12px;display:flex;gap:6px;flex-wrap:wrap;max-width:calc(100% - 24px)}\n.dock .tool{position:relative}\n.dock .badge{position:absolute;top:-6px;inset-inline-end:-6px;min-width:18px;height:18px;padding:0 5px;border-radius:9px;background:var(--bad);color:#fff;font-size:11px;display:grid;place-items:center}\nbody.o3d .hint{inset-block-end:auto;inset-block-start:56px}\n@media (max-width:760px){\n  body.o3d .view.panel{top:var(--top-h,58px);bottom:0;inset-inline:0;width:auto;border-radius:0;border:0}\n  body.o3d .toasts{bottom:calc(16px + env(safe-area-inset-bottom))}\n  body.o3d main{padding-bottom:0}\n  .dock .tool{padding:8px 11px}\n}\nbody:not(.o3d) .dock, body:not(.o3d) .panel-bar{display:none}\n@media (prefers-reduced-motion:reduce){*{animation:none!important}}\n</style>\n</head>\n<body>\n<header class=\"top\">\n  <div class=\"brand\">\n    <svg width=\"38\" height=\"38\" viewBox=\"0 0 64 64\" aria-hidden=\"true\"><rect width=\"64\" height=\"64\" rx=\"14\" fill=\"#2a2e32\"/><path d=\"M12 38a20 20 0 0 1 40 0z\" fill=\"#e9a23b\"/><path d=\"M38 24h12v14H38z\" fill=\"#c9762f\"/><path d=\"M6 44c14-6 24 4 52-2v6c-28 6-38-4-52 2z\" fill=\"#46b3e6\"/></svg>\n    <div><b>مكتب أقصى الفرات</b><small>للمقاولات والتجارة العامة · كركوك</small></div>\n  </div>\n  <span class=\"pill\" id=\"pill\"><i></i><span id=\"pill-t\">…</span></span>\n  <span class=\"sp\"></span>\n  <span class=\"clock\" id=\"clock\"></span>\n  <button class=\"iconbtn\" id=\"theme\" type=\"button\" aria-label=\"غيّر الألوان\" title=\"فاتح / غامق\">🌓</button>\n  <button class=\"iconbtn\" id=\"logout\" type=\"button\" aria-label=\"خروج\" title=\"خروج (تبديل الرمز)\" hidden>⏏</button>\n</header>\n\n<nav class=\"nav\" id=\"nav\" aria-label=\"أقسام المكتب\">\n  <button type=\"button\" data-view=\"home\"><span class=\"ic\">🏠</span>الرئيسية</button>\n  <button type=\"button\" data-view=\"laptop\"><span class=\"ic\">💻</span>اللابتوب</button>\n  <button type=\"button\" data-view=\"tenders\"><span class=\"ic\">📊</span>المناقصات</button>\n  <button type=\"button\" data-view=\"requests\"><span class=\"ic\">📥</span>الطلبات<span class=\"badge\" id=\"b-req\" hidden></span></button>\n  <button type=\"button\" data-view=\"office3d\"><span class=\"ic\">🧊</span>المكتب 3D</button>\n</nav>\n\n<main>\n  <!-- الدخول -->\n  <section class=\"view gate\" id=\"v-gate\" hidden>\n    <div class=\"card\">\n      <span class=\"eyebrow\">الدخول</span>\n      <div class=\"card-h\"><h2>اكتب رمز المكتب</h2></div>\n      <p class=\"muted small\">نفس الرمز اللي بـ OFFICE_PIN بإعدادات الوسيط. ينحفظ بهذا الجهاز بس.</p>\n      <form class=\"row\" id=\"pinf\"><input id=\"pin\" type=\"password\" autocomplete=\"current-password\" aria-label=\"رمز المكتب\" required><button class=\"btn primary\">ادخل</button></form>\n      <p class=\"small\" id=\"pin-msg\" role=\"alert\"></p>\n    </div>\n  </section>\n\n  <!-- الرئيسية -->\n  <section class=\"view panel\" id=\"v-home\" hidden>\n    <div class=\"panel-bar\"><b>🏠 الرئيسية</b><span class=\"sp\"></span><button class=\"btn\" type=\"button\" data-close>↩ رجوع للمكتب</button></div>\n    <div class=\"card\" id=\"hero-card\">\n      <div class=\"hero\">\n        <div class=\"dot\" id=\"h-dot\">💻</div>\n        <div style=\"flex:1;min-width:200px\">\n          <span class=\"eyebrow\" id=\"h-greet\">أهلاً</span>\n          <h2 id=\"h-state\">…</h2>\n          <div class=\"meta\"><span id=\"h-seen\"></span><span id=\"h-queue\"></span></div>\n        </div>\n        <button class=\"btn\" type=\"button\" data-cmd=\"status\" id=\"hero-status\">💻 تقرير الحالة</button>\n      </div>\n    </div>\n\n    <div class=\"stats\" id=\"stats\">\n      <button class=\"stat\" type=\"button\" data-go=\"tenders\"><b id=\"s-open\">–</b><span>مناقصة مفتوحة بالمحافظات الخمس</span></button>\n      <button class=\"stat warn\" type=\"button\" data-go=\"tenders\" data-soon=\"1\"><b id=\"s-soon\">–</b><span>تغلق خلال 7 أيام</span></button>\n      <button class=\"stat bad\" type=\"button\" data-go=\"requests\" data-st=\"جديد\"><b id=\"s-new\">–</b><span>طلب جديد</span></button>\n      <button class=\"stat\" type=\"button\" data-go=\"requests\" data-st=\"قيد العمل\"><b id=\"s-work\">–</b><span>قيد العمل</span></button>\n    </div>\n    <p class=\"small muted\" id=\"data-off\" hidden>حتى تطلع المناقصات والطلبات هنا: بإعدادات الوسيط (Cloudflare) ضيف متغير Secret اسمه <b>API_KEY</b> بنفس قيمة API_KEY اللي بـ Script Properties.</p>\n\n    <div class=\"grid\">\n      <section class=\"card span-7\" id=\"quick-card\">\n        <div class=\"card-h\"><h3>شغلات سريعة</h3></div>\n        <div class=\"quick\">\n          <button class=\"qa\" type=\"button\" data-pick=\"printfile\"><span class=\"ic\">🖨️</span><b>اطبع ملف</b><span>PDF أو Word أو صورة</span></button>\n          <button class=\"qa\" type=\"button\" data-pick=\"tender\" id=\"qa-tender\"><span class=\"ic\">📦</span><b>مناقصة جديدة</b><span>دز طلب مناقصة xlsx</span></button>\n          <button class=\"qa\" type=\"button\" data-cmd=\"docs\"><span class=\"ic\">⏰</span><b>المستمسكات</b><span>شنو ينتهي قريباً</span></button>\n          <button class=\"qa\" type=\"button\" data-cmd=\"text\"><span class=\"ic\">✍️</span><b>رسالة للشاشة</b><span>تطلع على اللابتوب</span></button>\n          <button class=\"qa\" type=\"button\" data-cmd=\"print\"><span class=\"ic\">📄</span><b>صفحة تجربة</b><span>تأكد الطابعة شغّالة</span></button>\n          <a class=\"qa\" id=\"qa-archive\" target=\"_blank\" rel=\"noopener\"><span class=\"ic\">🗂️</span><b>الأرشيف</b><span>يفتح بالدرايف</span></a>\n        </div>\n      </section>\n      <section class=\"card span-5\">\n        <div class=\"card-h\"><h3>تغلق قريباً</h3><span class=\"sp\"></span><button class=\"btn sm\" type=\"button\" data-go=\"tenders\">كلها</button></div>\n        <ul class=\"list-soon\" id=\"soon\"><li><div class=\"skeleton\" style=\"flex:1\"></div></li></ul>\n      </section>\n      <section class=\"card span-12\" id=\"feed-card\">\n        <div class=\"card-h\"><h3>آخر الأحداث</h3><span class=\"sp\"></span><span class=\"small muted\">الأوامر ونتايج اللابتوب</span></div>\n        <ul class=\"feed\" id=\"feed-home\"></ul>\n      </section>\n    </div>\n  </section>\n\n  <!-- اللابتوب -->\n  <section class=\"view panel\" id=\"v-laptop\" hidden>\n    <div class=\"panel-bar\"><b>💻 اللابتوب والطباعة</b><span class=\"sp\"></span><button class=\"btn\" type=\"button\" data-close>↩ رجوع للمكتب</button></div>\n    <div class=\"grid\">\n      <section class=\"card span-6\">\n        <div class=\"card-h\"><h2>الطباعة</h2></div>\n        <label class=\"drop\" id=\"drop-print\">\n          <span class=\"ic\">🖨️</span><b>دوس هنا أو اسحب الملفات</b><span class=\"small muted\">PDF، Word، Excel، صور · لحد 150 ميغا للملف</span>\n          <input type=\"file\" id=\"f-print\" multiple hidden accept=\".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.jpg,.jpeg,.png,.txt\">\n        </label>\n        <ul class=\"uplist\" id=\"up-print\"></ul>\n        <div class=\"actions\"><button class=\"btn\" type=\"button\" data-cmd=\"print\">📄 صفحة تجربة</button></div>\n      </section>\n      <section class=\"card span-6\" id=\"factory-card\">\n        <div class=\"card-h\"><h2>مصنع المناقصات</h2></div>\n        <p class=\"muted small\">عبّي «طلب مناقصة.xlsx» (الشركة، الجهة، رقم الدعوة، المواد بالأسعار) ودزه. المصنع باللابتوب يبني الحزمة ويحفظها بالأرشيف، والخلاصة توصلك هنا وبالبوت.</p>\n        <label class=\"drop\" id=\"drop-tender\">\n          <span class=\"ic\">📦</span><b>دز طلب المناقصة</b><span class=\"small muted\">ملف xlsx</span>\n          <input type=\"file\" id=\"f-tender\" hidden accept=\".xlsx,.json\">\n        </label>\n        <ul class=\"uplist\" id=\"up-tender\"></ul>\n        <div class=\"actions\"><button class=\"btn\" type=\"button\" data-cmd=\"docs\">⏰ فحص المستمسكات</button></div>\n      </section>\n      <section class=\"card span-12\">\n        <div class=\"card-h\"><h2>التحكم باللابتوب</h2><span class=\"sp\"></span><span class=\"pill\" id=\"pill2\" style=\"background:var(--raised);color:var(--fg)\"><i></i><span></span></span></div>\n        <form class=\"row\" id=\"askf\"><input type=\"text\" id=\"ask\" maxlength=\"300\" placeholder=\"رسالة تطلع على شاشة اللابتوب\" aria-label=\"رسالة للابتوب\"><button class=\"btn primary\">أرسل</button></form>\n        <div class=\"actions\">\n          <button class=\"btn\" type=\"button\" data-cmd=\"status\">💻 تقرير الحالة</button>\n          <button class=\"btn\" type=\"button\" data-cmd=\"lock\">🔒 اقفل الشاشة</button>\n          <button class=\"btn\" type=\"button\" data-cmd=\"sleep\">🌙 نوّم</button>\n          <button class=\"btn\" type=\"button\" data-cmd=\"restart\">🔄 إعادة تشغيل</button>\n          <button class=\"btn danger\" type=\"button\" data-cmd=\"shutdown\">⏻ طفّي</button>\n        </div>\n        <p class=\"small muted\">كل أمر يوصل لصاحب البوت بتلغرام بنفس الوقت. إذا اللابتوب مطفي أو نايم، الأمر ينتظر وينفذ أول ما يشتغل.</p>\n      </section>\n      <section class=\"card span-12\">\n        <div class=\"card-h\"><h3>سجل اللابتوب</h3><span class=\"sp\"></span><button class=\"btn sm\" type=\"button\" id=\"feed-refresh\">🔄 تحديث</button></div>\n        <ul class=\"feed\" id=\"feed-laptop\"></ul>\n      </section>\n    </div>\n  </section>\n\n  <!-- المناقصات -->\n  <section class=\"view panel\" id=\"v-tenders\" hidden>\n    <div class=\"panel-bar\"><b>📊 المناقصات</b><span class=\"sp\"></span><button class=\"btn\" type=\"button\" data-close>↩ رجوع للمكتب</button></div>\n    <div class=\"card\">\n      <div class=\"card-h\"><h2>المناقصات</h2><span class=\"sp\"></span><span class=\"small muted\" id=\"t-at\"></span><button class=\"btn sm\" type=\"button\" id=\"t-refresh\">🔄</button></div>\n      <div class=\"chips\" id=\"t-src\" role=\"group\" aria-label=\"المصدر\">\n        <button type=\"button\" class=\"chip\" data-src=\"itp\" aria-pressed=\"true\">📡 المنصة مباشرة</button>\n        <button type=\"button\" class=\"chip\" data-src=\"sheet\" aria-pressed=\"false\">⭐ المنتقاة (النشرة)</button>\n      </div>\n      <p class=\"small muted\" id=\"t-src-note\"></p>\n      <div class=\"toolbar\">\n        <input type=\"search\" id=\"t-q\" placeholder=\"دوّر بالعنوان أو الجهة أو الرقم\" aria-label=\"بحث بالمناقصات\">\n        <label class=\"tog\"><input type=\"checkbox\" id=\"t-open\" checked> المفتوحة بس</label>\n        <label class=\"tog\"><input type=\"checkbox\" id=\"t-soon\"> تغلق خلال 7 أيام</label>\n        <label class=\"tog\"><input type=\"checkbox\" id=\"t-build\"> أشغال وإنشائي بس</label>\n      </div>\n      <div class=\"chips\" id=\"t-gov\"></div>\n    </div>\n    <div class=\"items\" id=\"t-list\"></div>\n  </section>\n\n  <!-- الطلبات -->\n  <section class=\"view panel\" id=\"v-requests\" hidden>\n    <div class=\"panel-bar\"><b>📥 الطلبات</b><span class=\"sp\"></span><button class=\"btn\" type=\"button\" data-close>↩ رجوع للمكتب</button></div>\n    <div class=\"card\">\n      <div class=\"card-h\"><h2>طلبات البوت</h2><span class=\"sp\"></span><span class=\"small muted\" id=\"r-at\"></span><button class=\"btn sm\" type=\"button\" data-refresh=\"requests\">🔄</button></div>\n      <div class=\"toolbar\"><input type=\"search\" id=\"r-q\" placeholder=\"دوّر بالرقم أو الاسم أو النص\" aria-label=\"بحث بالطلبات\"></div>\n      <div class=\"chips\" id=\"r-st\"></div>\n    </div>\n    <div class=\"items\" id=\"r-list\"></div>\n  </section>\n\n  <!-- المكتب 3D -->\n  <section class=\"view\" id=\"v-office3d\" hidden>\n    <div class=\"stage\" id=\"stage\">\n      <canvas id=\"c\" aria-label=\"المكتب ثلاثي الأبعاد\"></canvas>\n      <div id=\"spots\"></div>\n      <div class=\"tools\">\n        <button class=\"tool\" id=\"t-walk\" type=\"button\">🚶 تجول 360</button>\n        <button class=\"tool\" id=\"t-next\" type=\"button\" hidden>➡️ المحطة الجاية</button>\n        <button class=\"tool\" id=\"t-lights\" type=\"button\">💡 الإضاءة</button>\n      </div>\n      <div class=\"dock\" id=\"dock\" aria-label=\"أقسام المكتب\">\n        <button class=\"tool\" type=\"button\" data-view=\"home\">🏠 الرئيسية</button>\n        <button class=\"tool\" type=\"button\" data-view=\"laptop\">💻 اللابتوب والطباعة</button>\n        <button class=\"tool\" type=\"button\" data-view=\"tenders\">📊 المناقصات</button>\n        <button class=\"tool\" type=\"button\" data-view=\"requests\">📥 الطلبات<span class=\"badge\" id=\"b-req2\" hidden></span></button>\n      </div>\n      <div class=\"hint\" id=\"hint\">اسحب حتى تتلفت · اضغط على أي شي مأشر</div>\n      <div class=\"loading3d\" id=\"loading3d\">دا يحمّل المكتب…</div>\n    </div>\n    <p class=\"small muted\">اضغط على اللابتوب أو الطابعة حتى تروح لأوامرها، وعلى الشاشة حتى تشوف المناقصات.</p>\n  </section>\n</main>\n\n<div class=\"toasts\" id=\"toasts\" aria-live=\"polite\"></div>\n<dialog id=\"dlg\"><h3 id=\"dlg-t\"></h3><p class=\"muted\" id=\"dlg-p\"></p><form method=\"dialog\" class=\"actions\"><button class=\"btn\" value=\"no\">لا</button><button class=\"btn primary\" value=\"yes\" id=\"dlg-ok\">نعم</button></form></dialog>\n\n<script>\n(function(){\n\"use strict\";\nconst $ = id => document.getElementById(id);\nconst reduced = window.matchMedia(\"(prefers-reduced-motion: reduce)\").matches;\nconst fontsReady = (document.fonts && document.fonts.ready) ? document.fonts.ready : Promise.resolve();\n// على الوسيط الصفحة تكون بـ /office وتكدر تحچي ويه البوت؛ بأي مكان ثاني تشتغل تجربة ببيانات وهمية\nconst LIVE = location.pathname.indexOf(\"/office\") === 0;\nconst ARCHIVE = \"https://drive.google.com/drive/folders/18ypIMmqpsXTlMFNFN0LtX64V0ipAUXSY\";\nconst NAME = \"أقصى الفرات\", SUB = \"للمقاولات والتجارة العامة\";\nconst ONLINE_MS = 6*60000; // اللابتوب يدز نبضة كل 3 دقايق\nconst MAX_FILE = 150*1024*1024;\nconst PART = 16*1024*1024; // قطعة الرفع (الوسيط يقبل لحد 20)\nconst OPEN_ST = [\"ما تهمنا\",\"اعتذرنا\",\"منتهية\",\"محالة لنا\"];\n\n// ---------- helpers ----------\nfunction store(k, v){ try { if (v === undefined) return localStorage.getItem(k) || \"\"; if (v) localStorage.setItem(k, v); else localStorage.removeItem(k); } catch(e) { return \"\"; } }\nconst esc = s => String(s == null ? \"\" : s).replace(/[&<>\"']/g, ch => ({\"&\":\"&amp;\",\"<\":\"&lt;\",\">\":\"&gt;\",'\"':\"&quot;\",\"'\":\"&#39;\"}[ch]));\nfunction kirkukNow(){\n  const parts = new Intl.DateTimeFormat(\"en-GB\",{timeZone:\"Asia/Baghdad\",hour:\"2-digit\",minute:\"2-digit\",second:\"2-digit\",hour12:false}).formatToParts(new Date());\n  const g = t => +parts.find(p => p.type === t).value;\n  return {h:g(\"hour\")%24, m:g(\"minute\"), s:g(\"second\")};\n}\nconst pad2 = n => String(n).padStart(2,\"0\");\nconst hm = t => pad2(t.h)+\":\"+pad2(t.m);\nconst today = () => new Intl.DateTimeFormat(\"ar-IQ-u-nu-latn\",{timeZone:\"Asia/Baghdad\",weekday:\"long\",day:\"numeric\",month:\"long\"}).format(new Date());\nconst baghdadDate = d => new Intl.DateTimeFormat(\"en-CA\",{timeZone:\"Asia/Baghdad\"}).format(d||new Date()); // YYYY-MM-DD\nfunction ago(ms){\n  const m = Math.round((Date.now()-ms)/60000);\n  if (m < 1) return \"هسة\";\n  if (m < 60) return \"قبل \" + m + \" دقيقة\";\n  const h = Math.round(m/60); if (h < 24) return \"قبل \" + h + \" ساعة\";\n  return new Intl.DateTimeFormat(\"ar-IQ-u-nu-latn\",{timeZone:\"Asia/Baghdad\",day:\"numeric\",month:\"numeric\",hour:\"2-digit\",minute:\"2-digit\"}).format(new Date(ms));\n}\n/** كم يوم باقي على تاريخ الغلق (YYYY-MM-DD أو نص بيه تاريخ). null إذا ما ينفهم. */\nfunction daysLeft(s){\n  const m = String(s||\"\").match(/(\\d{4})[-\\/](\\d{1,2})[-\\/](\\d{1,2})/) || String(s||\"\").match(/(\\d{1,2})[-\\/](\\d{1,2})[-\\/](\\d{4})/);\n  if (!m) return null;\n  const [y,mo,d] = m[1].length === 4 ? [m[1],m[2],m[3]] : [m[3],m[2],m[1]];\n  const t = Date.UTC(+y, +mo-1, +d), n = baghdadDate().split(\"-\");\n  return Math.round((t - Date.UTC(+n[0], +n[1]-1, +n[2])) / 86400000);\n}\nfunction leftTag(n){\n  if (n === null) return \"\";\n  if (n < 0) return `<span class=\"tag\">انتهت</span>`;\n  if (n === 0) return `<span class=\"tag bad\">تغلق اليوم</span>`;\n  if (n <= 3) return `<span class=\"tag bad\">باقي ${n} ${n===1?\"يوم\":\"أيام\"}</span>`;\n  if (n <= 7) return `<span class=\"tag warn\">باقي ${n} أيام</span>`;\n  return `<span class=\"tag\">باقي ${n} يوم</span>`;\n}\nfunction toast(text, bad){ const t = document.createElement(\"div\"); t.className = \"toast\" + (bad?\" bad\":\"\"); t.textContent = text; $(\"toasts\").appendChild(t); setTimeout(()=>t.remove(), 3800); }\nfunction ask(title, body, ok){\n  const d = $(\"dlg\"); $(\"dlg-t\").textContent = title; $(\"dlg-p\").textContent = body||\"\"; $(\"dlg-ok\").textContent = ok||\"نعم\";\n  return new Promise(res => { d.returnValue = \"\"; d.onclose = () => res(d.returnValue === \"yes\"); d.showModal(); });\n}\n\n// ---------- theme ----------\nfunction applyTheme(){ const t = store(\"aqsa-theme\"); if (t) document.documentElement.dataset.theme = t; else delete document.documentElement.dataset.theme; }\n$(\"theme\").addEventListener(\"click\", () => {\n  const dark = document.documentElement.dataset.theme ? document.documentElement.dataset.theme === \"dark\" : matchMedia(\"(prefers-color-scheme: dark)\").matches;\n  store(\"aqsa-theme\", dark ? \"light\" : \"dark\"); applyTheme();\n});\napplyTheme();\n\n// ---------- API ----------\nconst PIN_KEY = \"aqsa-office-pin\";\nconst getPin = () => store(PIN_KEY);\nclass Locked extends Error {}\nclass NoPin extends Error {}\nasync function api(path, opts){\n  const pin = getPin(); if (!pin) throw new NoPin();\n  opts = opts || {};\n  opts.headers = Object.assign({\"X-Office-Pin\": pin}, opts.headers||{});\n  const r = await fetch(path, opts);\n  // 403 «owner only» = الرمز صح بس الشغلة مو إله (رمز المدير)، فما نمسح الرمز\n  if (r.status === 403 && !(r.headers.get(\"Content-Type\")||\"\").includes(\"json\")) { store(PIN_KEY, \"\"); showGate(\"الرمز غلط أو تغيّر. اكتبه مرة ثانية.\"); throw new NoPin(); }\n  if (r.status === 429) { showGate(\"انقفل الدخول ربع ساعة بسبب محاولات غلط كثيرة.\"); throw new Locked(); }\n  let body = null; try { body = await r.json(); } catch(e) {}\n  if (!r.ok) { const e = new Error((body && body.error) || (\"HTTP \" + r.status)); e.status = r.status; throw e; }\n  return body;\n}\n\n// ---------- state ----------\nconst S = {view:\"office3d\", status:null, tenders:null, tendersAt:0, requests:null, requestsAt:0, dataOn:true,\n  tGov:\"الكل\", rSt:\"الكل\", itp:null, itpAt:0, itpSync:0, itpOpen:0, tSrc:\"itp\"};\nconst ITP_GOVS = [\"كركوك\",\"نينوى\",\"صلاح الدين\",\"الأنبار\",\"بغداد\"];\nconst GOV_ORDER = g => { const i = ITP_GOVS.indexOf(g); return i < 0 ? 9 : i; };\nconst money = v => { const n = Number(String(v||\"\").replace(/[^\\d.]/g,\"\")); return n ? n.toLocaleString(\"en-US\") : String(v||\"\"); };\n/** مناقصة المنصة بنفس شكل مناقصات النشرة حتى ينعرضن بنفس الكروت. */\nfunction fromItp(x){\n  return {key:x.id, src:\"itp\", title:x.title, entity:x.entity, ministry:x.ministry, number:x.number, gov:x.gov, category:x.subject, type:x.type,\n    cost:x.cost ? money(x.cost) + (x.cur && x.cur !== \"IQD\" ? \" \" + x.cur : \"\") : \"\", doc:x.doc ? money(x.doc) : \"\", closing:x.close, publish:x.publish,\n    link:\"https://itp.iq/BUSINESS/tenders/\" + x.id, pdf:x.pdf, place:x.place, tags:x.tags||[], ext:x.ext, rep:x.rep, status:\"\"};\n}\n\n// ---------- demo data (خارج الوسيط) ----------\nconst DEMO = (() => {\n  const d = n => baghdadDate(new Date(Date.now()+n*864e5));\n  return {\n    status: {ok:true, now:Date.now(), kv:true, data:true, seen:Date.now()-90e3, queued:0, feed:[\n      {k:\"done\", t:Date.now()-5*60e3, x:\"🖨️ انطبعت صفحة التجربة\"},\n      {k:\"cmd\", t:Date.now()-6*60e3, x:\"🌐 🖨️ اطبع صفحة تجربة\"},\n      {k:\"done\", t:Date.now()-50*60e3, x:\"⏰ المستمسكات: هوية الغرفة تنتهي بعد 21 يوم\"},\n      {k:\"cmd\", t:Date.now()-52*60e3, x:\"🤖 ⏰ فحص المستمسكات\"}]},\n    tenders: [\n      {key:\"1\", title:\"تأهيل طريق ريفي في ناحية الملتقى\", entity:\"مديرية طرق وجسور كركوك\", number:\"12/2026\", gov:\"كركوك\", category:\"إنشائي\", cost:\"450,000,000\", closing:d(2), link:\"https://itp.iq\", fit:\"مؤهل (درجة خامسة)\", notes:\"زيارة موقع إلزامية\", status:\"جديدة\"},\n      {key:\"2\", title:\"بناء مدرسة 12 صف\", entity:\"مديرية تربية الأنبار\", number:\"7/2026\", gov:\"الأنبار\", category:\"إنشائي\", cost:\"1,200,000,000\", closing:d(6), link:\"\", fit:\"تحقق من سقف الكلفة\", notes:\"\", status:\"جديدة\"},\n      {key:\"3\", title:\"تجهيز محولات توزيع\", entity:\"الشركة العامة لتوزيع كهرباء الشمال\", number:\"LMD-16/2026\", gov:\"كركوك\", category:\"تجهيز\", cost:\"\", closing:d(11), link:\"\", fit:\"\", notes:\"تخويل مصنع مطلوب\", status:\"جديدة\"},\n      {key:\"4\", title:\"صيانة مجاري حي الأندلس\", entity:\"بلدية الموصل\", number:\"33/2026\", gov:\"نينوى\", category:\"إنشائي\", cost:\"300,000,000\", closing:d(19), link:\"\", fit:\"مؤهل\", notes:\"\", status:\"جديدة\"}],\n    itp: {at:Date.now()-12*60e3, open:187, items:[\n      {id:\"d1\", title:\"تأهيل شارع المعارض في كركوك\", entity:\"مديرية بلديات كركوك\", ministry:\"وزارة الإعمار والإسكان\", number:\"14/2026\", gov:\"كركوك\", subject:\"اشغال\", type:\"المناقصة العامة\", cost:\"640000000\", cur:\"IQD\", doc:\"150000\", close:d(4)+\" 12:00\", publish:d(-6), place:\"مديرية بلديات كركوك\", tags:[\"مشاريع الطرق والجسور\"], pdf:\"\", ext:0, rep:0},\n      {id:\"d2\", title:\"SPARE BALL VALVES FOR GAS INLET STATION\", entity:\"شركة غاز الشمال\", ministry:\"وزارة النفط\", number:\"G-77/2026\", gov:\"كركوك\", subject:\"تجهيز\", type:\"المناقصة العامة\", cost:\"\", cur:\"IQD\", doc:\"100000\", close:d(9)+\" 12:00\", publish:d(-3), place:\"مقر شركة غاز الشمال\", tags:[], pdf:\"\", ext:1, rep:0},\n      {id:\"d3\", title:\"عمل توسعة مدخل الجامعة (باب الزراعة) جامعة الموصل\", entity:\"جامعة الموصل\", ministry:\"وزارة التعليم العالي والبحث العلمي\", number:\"2/2026\", gov:\"نينوى\", subject:\"اشغال\", type:\"المناقصة العامة\", cost:\"317896000\", cur:\"IQD\", doc:\"200000\", close:d(15)+\" 12:00\", publish:d(-1), place:\"رئاسة جامعة الموصل\", tags:[\"مشاريع الابنية والمنشأت\"], pdf:\"\", ext:0, rep:0},\n      {id:\"d4\", title:\"تأهيل طرق شارع 20 المرحلة الثانية\", entity:\"محافظة الانبار - قسم العقود\", ministry:\"\", number:\"9/2026\", gov:\"الأنبار\", subject:\"اشغال\", type:\"المناقصة العامة\", cost:\"1250000000\", cur:\"IQD\", doc:\"250000\", close:d(2)+\" 12:00\", publish:d(-10), place:\"ديوان محافظة الانبار\", tags:[], pdf:\"\", ext:0, rep:1},\n      {id:\"d5\", title:\"مناقصة عامة لتجهيز الأدوية\", entity:\"الشركة العامة لتسويق الادوية (كيماديا)\", ministry:\"وزارة الصحة\", number:\"31/2026\", gov:\"مركزي\", subject:\"تجهيز\", type:\"المناقصة العامة\", cost:\"\", cur:\"IQD\", doc:\"\", close:d(20)+\" 12:00\", publish:d(-2), place:\"\", tags:[], pdf:\"\", ext:0, rep:0}]},\n    requests: [\n      {id:\"R261010-002\", created:\"2026-10-10 11:20\", type:\"طلب\", requester:\"حارث\", company:\"أقصى الفرات\", number:\"\", entity:\"\", notes:\"سويلي كتاب تمديد كفالة 18478\", status:\"جديد\"},\n      {id:\"R261010-001\", created:\"2026-10-10 09:02\", type:\"اعتذار\", requester:\"حارث\", company:\"أنباء سبأ\", number:\"16\", entity:\"كهرباء الشمال\", notes:\"\", status:\"قيد العمل\"},\n      {id:\"R261009-004\", created:\"2026-10-09 15:40\", type:\"طلب\", requester:\"المدير\", company:\"أقصى الفرات\", number:\"12/2026\", entity:\"طرق وجسور كركوك\", notes:\"حزمة مناقصة بسعر +20%\", status:\"بانتظار موافقة المدير\"}]\n  };\n})();\n\n// ---------- views ----------\nconst VIEWS = [\"home\",\"laptop\",\"tenders\",\"requests\",\"office3d\"];\nfunction go(v, opts){\n  if (!VIEWS.includes(v)) v = \"office3d\";\n  if (S.owner === false) v = \"tenders\";\n  S.view = v;\n  // لحارث: المكتب 3D دائماً بالخلفية، والقسم ينفتح لوحة فوكه\n  const in3d = S.owner !== false;\n  document.body.classList.toggle(\"o3d\", in3d);\n  VIEWS.forEach(x => $(\"v-\"+x).hidden = !(x === v || (in3d && x === \"office3d\")));\n  $(\"v-gate\").hidden = true;\n  document.querySelectorAll(\"#nav button\").forEach(b => b.setAttribute(\"aria-current\", b.dataset.view === v ? \"page\" : \"false\"));\n  if (location.hash !== \"#\"+v) history.replaceState(null, \"\", \"#\"+v);\n  // الغرفة نفسها تعرض المناقصات والطلبات (التلفزيون والشاشة)، فتحتاج البيانات هم\n  const room = v === \"office3d\" || v === \"home\";\n  if (v === \"tenders\" || room) { loadItp(); if (room || S.tSrc === \"sheet\") loadData(\"tenders\"); }\n  if ((v === \"requests\" || room) && S.owner !== false) loadData(\"requests\");\n  if (in3d) start3D();\n  // بالموبايل اللوحة تغطي الغرفة، فنوكّف الرسم حتى ما ياكل البطارية\n  if (window.__office3d) window.__office3d.active(in3d && (v === \"office3d\" || innerWidth > 760));\n  if (in3d && v !== \"office3d\") $(\"v-\"+v).scrollTop = 0;\n  if (opts && opts.top !== false) window.scrollTo({top:0});\n}\nfunction showGate(msg){\n  VIEWS.forEach(x => $(\"v-\"+x).hidden = true);\n  document.body.classList.remove(\"o3d\");\n  $(\"logout\").hidden = true;\n  $(\"v-gate\").hidden = false; $(\"pin-msg\").textContent = msg || \"\"; $(\"pin\").value = \"\";\n  setTimeout(()=>$(\"pin\").focus(), 50);\n}\n// خروج: يمسح الرمز من هذا الجهاز حتى ينكتب رمز ثاني\n$(\"logout\").addEventListener(\"click\", async () => {\n  if (!(await ask(\"تطلع من الموقع؟\", \"الرمز ينمسح من هذا الجهاز وتكتبه مرة ثانية.\", \"اطلع\"))) return;\n  store(PIN_KEY, \"\"); S.owner = undefined; S.status = null; S.itp = null; S.tenders = null; S.requests = null; S.itpAt = S.tendersAt = S.requestsAt = 0;\n  document.querySelectorAll('#nav,#pill').forEach(el => el.hidden = false);\n  showGate(\"طلعت. اكتب الرمز حتى تدخل.\");\n});\n$(\"nav\").addEventListener(\"click\", e => { const b = e.target.closest(\"[data-view]\"); if (b) go(b.dataset.view); });\n$(\"dock\").addEventListener(\"click\", e => { const b = e.target.closest(\"[data-view]\"); if (b) go(b.dataset.view); });\ndocument.addEventListener(\"click\", e => { if (e.target.closest(\"[data-close]\")) go(\"office3d\"); });\ndocument.addEventListener(\"keydown\", e => { if (e.key === \"Escape\" && document.body.classList.contains(\"o3d\") && S.view !== \"office3d\" && !$(\"dlg\").open) go(\"office3d\"); });\n// ارتفاع الشريط الفوكاني، حتى المكتب واللوحات يبدون تحته\nfunction topH(){ document.documentElement.style.setProperty(\"--top-h\", document.querySelector(\".top\").offsetHeight + \"px\"); }\naddEventListener(\"resize\", topH); topH();\n$(\"pinf\").addEventListener(\"submit\", async e => {\n  e.preventDefault();\n  const v = $(\"pin\").value.trim(); if (!v) return;\n  store(PIN_KEY, v);\n  try { await refreshStatus(); toast(\"أهلاً، انربط هذا الجهاز ✓\"); go(location.hash.slice(1) || \"office3d\"); } catch(err) { if (!(err instanceof NoPin) && !(err instanceof Locked)) { $(\"pin-msg\").textContent = \"ما وصل للوسيط، تأكد من النت.\"; } }\n});\n\n// ---------- status & feed ----------\nasync function refreshStatus(){\n  if (!LIVE) { S.status = DEMO.status; renderStatus(); return; }\n  S.status = await api(\"/office/api\");\n  S.dataOn = !!S.status.data;\n  $(\"logout\").hidden = !LIVE;\n  // المدير (MANAGER_PIN) يشوف المناقصات بس، والباقي لحارث\n  const owner = S.status.role !== \"manager\";\n  S.owner = owner;\n  document.querySelectorAll('#nav,#pill').forEach(el => el.hidden = !owner);\n  if (!owner && S.view !== \"tenders\") go(\"tenders\");\n  renderStatus();\n}\nfunction laptopState(){\n  const s = S.status; if (!s) return {cls:\"\", text:\"…\", sub:\"\"};\n  if (!s.kv) return {cls:\"off\", text:\"طابور اللابتوب مو مربوط\", sub:\"اربط OFFICE_KV بإعدادات الوسيط\"};\n  if (!s.seen) return {cls:\"\", text:\"برنامج اللابتوب ما اتصل بعد\", sub:\"\"};\n  const on = s.now - s.seen <= ONLINE_MS;\n  return on ? {cls:\"on\", text:\"اللابتوب شغّال ومتصل\", sub:\"آخر نبضة \" + ago(s.seen + (Date.now()-s.now))}\n            : {cls:\"off\", text:\"اللابتوب مطفي أو نايم\", sub:\"آخر اتصال \" + ago(s.seen + (Date.now()-s.now))};\n}\nfunction renderStatus(){\n  const st = laptopState(), s = S.status || {};\n  for (const id of [\"pill\",\"pill2\"]) { const p = $(id); p.classList.remove(\"on\",\"off\"); if (st.cls) p.classList.add(st.cls); }\n  $(\"pill-t\").textContent = st.cls === \"on\" ? \"متصل\" : st.cls === \"off\" ? \"مو متصل\" : \"…\";\n  $(\"pill2\").querySelector(\"span\").textContent = st.text;\n  $(\"h-dot\").className = \"dot \" + st.cls; $(\"h-state\").textContent = st.text; $(\"h-seen\").textContent = st.sub;\n  $(\"h-queue\").textContent = s.queued ? `⏳ ${s.queued} أمر ينتظر اللابتوب` : \"\";\n  $(\"data-off\").hidden = S.dataOn;\n  const feed = s.feed || [];\n  const html = feed.length ? feed.map(f => `<li><span class=\"k ${f.k===\"done\"?\"done\":\"\"}\">${f.k===\"done\"?\"اللابتوب\":\"أمر\"}</span><span class=\"x\">${esc(f.x)}</span><time>${esc(ago(f.t + (Date.now()-(s.now||Date.now()))))}</time></li>`).join(\"\")\n    : `<li class=\"empty\">ماكو أحداث بعد. أي أمر تدزه من هنا أو من البوت يطلع هنا ويه نتيجته.</li>`;\n  $(\"feed-laptop\").innerHTML = html;\n  $(\"feed-home\").innerHTML = feed.length ? feed.slice(0,6).map(f => `<li><span class=\"k ${f.k===\"done\"?\"done\":\"\"}\">${f.k===\"done\"?\"اللابتوب\":\"أمر\"}</span><span class=\"x\">${esc(f.x)}</span><time>${esc(ago(f.t + (Date.now()-(s.now||Date.now()))))}</time></li>`).join(\"\") : html;\n  if (window.__office3d) window.__office3d.status(st);\n}\n$(\"feed-refresh\").addEventListener(\"click\", () => refreshStatus().then(()=>toast(\"انحدّث ✓\")).catch(()=>{}));\n\n// ---------- commands ----------\nconst CMD_LABEL = {print:\"صفحة تجربة\", status:\"تقرير الحالة\", docs:\"فحص المستمسكات\", lock:\"اقفل الشاشة\", sleep:\"نوّم\", restart:\"إعادة تشغيل\", shutdown:\"طفّي\", text:\"رسالة للشاشة\"};\nasync function sendCmd(cmd, text){\n  if (cmd === \"shutdown\" && !(await ask(\"أكيد تطفي اللابتوب؟\", \"بعدها ما يشتغل إلا واحد يدوس زر التشغيل. «نوّم» أحسن.\", \"طفّي\"))) return;\n  if (cmd === \"restart\" && !(await ask(\"أكيد تعيد تشغيل اللابتوب؟\", \"أي ملف مو محفوظ ممكن يروح.\", \"أعد التشغيل\"))) return;\n  if (window.__office3d) window.__office3d.cmd(cmd);\n  if (!LIVE) { toast(\"تجربة: «\" + CMD_LABEL[cmd] + \"» ما انرسل فعلاً\"); return; }\n  try {\n    const r = await fetch(\"/office/cmd\", {method:\"POST\", headers:{\"Content-Type\":\"application/json\"}, body:JSON.stringify({pin:getPin(), cmd, text:text||\"\"})});\n    if (r.status === 403) { store(PIN_KEY, \"\"); showGate(\"الرمز غلط أو تغيّر.\"); return; }\n    if (r.status === 429) { showGate(\"انقفل الدخول ربع ساعة.\"); return; }\n    if (!r.ok) throw new Error(r.status);\n    const on = laptopState().cls === \"on\";\n    toast(\"📤 انرسل: \" + CMD_LABEL[cmd] + (on ? \"\" : \" · ينتظر اللابتوب\"));\n    refreshStatus().catch(()=>{}); setTimeout(()=>refreshStatus().catch(()=>{}), 8000);\n  } catch(e) { toast(\"ما وصل، تأكد من النت\", true); }\n}\ndocument.addEventListener(\"click\", e => {\n  const c = e.target.closest(\"[data-cmd]\");\n  if (c) {\n    if (c.dataset.cmd === \"text\") { go(\"laptop\"); setTimeout(()=>$(\"ask\").focus(), 60); return; }\n    sendCmd(c.dataset.cmd); return;\n  }\n  const g = e.target.closest(\"[data-go]\");\n  if (g) {\n    if (g.dataset.soon) { $(\"t-soon\").checked = true; }\n    if (g.dataset.st) { S.rSt = g.dataset.st; }\n    go(g.dataset.go); return;\n  }\n  const p = e.target.closest(\"[data-pick]\");\n  if (p) { $(p.dataset.pick === \"tender\" ? \"f-tender\" : \"f-print\").click(); return; }\n  const rf = e.target.closest(\"[data-refresh]\");\n  if (rf) { loadData(rf.dataset.refresh, true); return; }\n});\n$(\"askf\").addEventListener(\"submit\", e => { e.preventDefault(); const v = $(\"ask\").value.trim(); if (!v) return; sendCmd(\"text\", v.slice(0,300)); $(\"ask\").value = \"\"; });\n\n// ---------- uploads ----------\nasync function upload(cmd, files){\n  const list = $(cmd === \"tender\" ? \"up-tender\" : \"up-print\");\n  if (S.view !== \"laptop\") go(\"laptop\");\n  for (const f of files) {\n    const li = document.createElement(\"li\"); li.innerHTML = `<span>${esc(f.name)}</span><span class=\"tag\">يرفع…</span>`; list.prepend(li);\n    const tag = li.lastChild;\n    const fail = t => { tag.className = \"tag bad\"; tag.textContent = t; };\n    if (f.size > MAX_FILE) { fail(\"أكبر من 150 ميغا\"); continue; }\n    if (cmd === \"tender\" && !/\\.(xlsx|json)$/i.test(f.name)) { fail(\"لازم xlsx\"); continue; }\n    if (window.__office3d && cmd === \"printfile\") window.__office3d.cmd(\"print\");\n    if (!LIVE) { tag.className = \"tag ok\"; tag.textContent = \"تجربة ✓\"; continue; }\n    try {\n      // الملف يرتفع قطع (16 ميغا) حتى يكدر يوصل 150 ميغا، وكل قطعة تنعاد مرتين إذا فشلت\n      const id = \"f\" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);\n      const parts = Math.max(1, Math.ceil(f.size / PART));\n      for (let n = 0; n < parts; n++) {\n        if (parts > 1) tag.textContent = \"يرفع \" + Math.round(n*100/parts) + \"%\";\n        const blob = f.slice(n*PART, (n+1)*PART);\n        for (let tryN = 0; ; tryN++) {\n          try { await api(\"/office/part?id=\" + id + \"&n=\" + n, {method:\"POST\", headers:{\"Content-Type\":\"application/octet-stream\"}, body:blob}); break; }\n          catch(e) { if (e instanceof NoPin || e instanceof Locked || tryN >= 2) throw e; await new Promise(r => setTimeout(r, 1500*(tryN+1))); }\n        }\n      }\n      await api(\"/office/commit\", {method:\"POST\", headers:{\"Content-Type\":\"application/json\"}, body:JSON.stringify({cmd, name:f.name, id, parts, size:f.size})});\n      tag.className = \"tag ok\"; tag.textContent = cmd === \"tender\" ? \"انرسل للمصنع ✓\" : \"انرسل للطابعة ✓\";\n    } catch(e) { if (e instanceof NoPin || e instanceof Locked) return; fail(e.status === 413 ? \"كبير\" : \"ما انرسل\"); }\n  }\n  refreshStatus().catch(()=>{});\n}\nfunction wireDrop(zoneId, inputId, cmd){\n  const z = $(zoneId), inp = $(inputId);\n  inp.addEventListener(\"change\", () => { if (inp.files.length) upload(cmd, [...inp.files]); inp.value = \"\"; });\n  [\"dragenter\",\"dragover\"].forEach(ev => z.addEventListener(ev, e => { e.preventDefault(); z.classList.add(\"over\"); }));\n  [\"dragleave\",\"drop\"].forEach(ev => z.addEventListener(ev, e => { e.preventDefault(); z.classList.remove(\"over\"); }));\n  z.addEventListener(\"drop\", e => { const fs = [...(e.dataTransfer.files||[])]; if (fs.length) upload(cmd, cmd === \"tender\" ? fs.slice(0,1) : fs); });\n}\nwireDrop(\"drop-print\",\"f-print\",\"printfile\");\nwireDrop(\"drop-tender\",\"f-tender\",\"tender\");\n$(\"qa-archive\").href = ARCHIVE;\n\n// ---------- data (tenders / requests) ----------\nconst loading = {};\nasync function loadData(what, fresh){\n  if (what === \"itp\") return loadItp(fresh);\n  const fresher = what === \"tenders\" ? S.tendersAt : S.requestsAt;\n  if (!fresh && fresher && Date.now() - fresher < 120000) return;\n  if (loading[what]) return; loading[what] = true;\n  try {\n    let items;\n    if (!LIVE) items = DEMO[what];\n    else {\n      if (!S.dataOn) { renderData(); return; }\n      const r = await api(\"/office/data?what=\" + what + (fresh ? \"&fresh=1\" : \"\"));\n      items = r.items || [];\n    }\n    S[what] = items; S[what+\"At\"] = Date.now();\n    if (fresh) toast(\"انحدّث ✓\");\n  } catch(e) {\n    if (e instanceof NoPin || e instanceof Locked) return;\n    if (e.status === 503) S.dataOn = false;\n    else if (e.status === 403) {}\n    else toast(\"ما كدرت أجيب \" + (what === \"tenders\" ? \"المناقصات\" : \"الطلبات\"), true);\n  } finally { loading[what] = false; renderData(); }\n}\nasync function loadItp(fresh){\n  if (!fresh && S.itpAt && Date.now() - S.itpAt < 120000) return;\n  if (loading.itp) return; loading.itp = true;\n  try {\n    const r = LIVE ? await api(\"/office/data?what=itp\" + (fresh ? \"&fresh=1\" : \"\")) : DEMO.itp;\n    S.itp = (r.items || []).map(fromItp); S.itpSync = r.at || 0; S.itpOpen = r.open || 0; S.itpAt = Date.now();\n    if (fresh) toast(\"انحدّثت من المنصة ✓\");\n  } catch(e) {\n    if (e instanceof NoPin || e instanceof Locked) return;\n    if (!S.itp) S.itp = false;\n    if (fresh) toast(\"ما كدرت أوصل للمنصة\", true);\n  } finally { loading.itp = false; renderData(); }\n}\n/** مناقصات الصفحة الرئيسية: من المنصة (المحافظات الخمس) إذا موجودة، وإلا النشرة. */\nfunction homeTenders(){\n  if (S.itp) return S.itp.filter(t => ITP_GOVS.includes(t.gov) && (daysLeft(t.closing) === null || daysLeft(t.closing) >= 0));\n  return openTenders();\n}\nfunction openTenders(){ return (S.tenders||[]).filter(t => !OPEN_ST.includes(t.status) && (daysLeft(t.closing) === null || daysLeft(t.closing) >= 0)); }\nfunction sortTenders(a){\n  return a.slice().sort((x,y) => {\n    const kx = x.gov === \"كركوك\" ? 0 : 1, ky = y.gov === \"كركوك\" ? 0 : 1;\n    if (x.closing && y.closing && x.closing.slice(0,10) === y.closing.slice(0,10)) return kx - ky;\n    const dx = daysLeft(x.closing), dy = daysLeft(y.closing);\n    return (dx === null ? 999 : dx) - (dy === null ? 999 : dy) || kx - ky;\n  });\n}\nfunction renderData(){\n  // stats\n  const open = homeTenders(), soon = open.filter(t => { const n = daysLeft(t.closing); return n !== null && n <= 7; });\n  const haveT = !!(S.itp || S.tenders);\n  const reqs = S.requests || [];\n  $(\"s-open\").textContent = haveT ? open.length : \"–\";\n  $(\"s-soon\").textContent = haveT ? soon.length : \"–\";\n  $(\"s-new\").textContent = S.requests ? reqs.filter(r => r.status === \"جديد\").length : \"–\";\n  $(\"s-work\").textContent = S.requests ? reqs.filter(r => r.status === \"قيد العمل\").length : \"–\";\n  const nNew = reqs.filter(r => r.status === \"جديد\").length;\n  $(\"b-req\").hidden = !nNew; $(\"b-req\").textContent = nNew;\n  $(\"b-req2\").hidden = !nNew; $(\"b-req2\").textContent = nNew;\n  $(\"data-off\").hidden = S.dataOn;\n  // soon list\n  const top = sortTenders(open).slice(0,5);\n  $(\"soon\").innerHTML = !haveT && S.itp === false && !S.dataOn ? `<li class=\"empty\">ماكو مصدر مناقصات بعد.</li>` : !haveT ? `<li><div class=\"skeleton\" style=\"flex:1\"></div></li>` :\n    top.length ? top.map(t => `<li><span title=\"${esc(t.title)}\">${esc(t.title||t.entity)}</span><span class=\"tag\">${esc(t.gov)}</span>${leftTag(daysLeft(t.closing))}</li>`).join(\"\") : `<li class=\"empty\">ماكو مناقصات مفتوحة.</li>`;\n  renderTenders(); renderRequests();\n  if (window.__office3d) window.__office3d.tenders(open.length, soon.length, top);\n}\nfunction renderTenders(){\n  const box = $(\"t-list\"), itp = S.tSrc === \"itp\";\n  document.querySelectorAll(\"#t-src [data-src]\").forEach(b => b.setAttribute(\"aria-pressed\", b.dataset.src === S.tSrc));\n  $(\"t-open\").closest(\"label\").hidden = itp;\n  $(\"t-src-note\").textContent = itp ? (S.itp ? `كل المناقصات المفتوحة بمنصة الإعلانات الموحدة (itp.iq) للمحافظات الخمس، ويه «مركزي» للوزارات والشركات العامة اللي ما محددة محافظتها. تتحدّث وحدها كل نص ساعة${S.itpSync ? \" · آخر سحب \" + ago(S.itpSync) : \"\"}${S.itpOpen ? \" · بالمنصة كلها \" + S.itpOpen + \" مفتوحة\" : \"\"}.` : \"\")\n    : \"المناقصات اللي Claude ينتقيها بالنشرة الصباحية، ويه تقييم الأهلية.\";\n  if (itp && S.itp === false) { box.innerHTML = `<div class=\"card\"><p class=\"muted\">ما كدرت أجيب مناقصات المنصة. إذا الوسيط جديد، السحب الأول يصير خلال دقايق؛ دوس 🔄.</p></div>`; return; }\n  if (!itp && !S.dataOn) { box.innerHTML = `<div class=\"card\"><p class=\"muted\">حتى تطلع النشرة هنا ضيف <b>API_KEY</b> كمتغير Secret بالوسيط (نفس قيمة API_KEY بـ Script Properties).</p></div>`; return; }\n  const src = itp ? S.itp : S.tenders;\n  if (!src) { box.innerHTML = `<div class=\"item\"><div class=\"skeleton\"></div><div class=\"skeleton\" style=\"width:60%\"></div></div>`.repeat(3); return; }\n  $(\"t-at\").textContent = (itp ? S.itpAt : S.tendersAt) ? \"انحدّث \" + ago(itp ? S.itpAt : S.tendersAt) : \"\";\n  const base = itp ? src.filter(t => daysLeft(t.closing) === null || daysLeft(t.closing) >= 0) : $(\"t-open\").checked ? openTenders() : src;\n  const govs = [\"الكل\", ...[...new Set(base.map(t => t.gov).filter(Boolean))].sort((a,b) => GOV_ORDER(a) - GOV_ORDER(b))];\n  if (!govs.includes(S.tGov)) S.tGov = \"الكل\";\n  $(\"t-gov\").innerHTML = govs.map(g => `<button type=\"button\" class=\"chip\" data-gov=\"${esc(g)}\" aria-pressed=\"${g===S.tGov}\">${esc(g)} <span class=\"muted\">${g===\"الكل\"?base.length:base.filter(t=>t.gov===g).length}</span></button>`).join(\"\");\n  const q = $(\"t-q\").value.trim();\n  let rows = base.filter(t => S.tGov === \"الكل\" || t.gov === S.tGov);\n  if ($(\"t-soon\").checked) rows = rows.filter(t => { const n = daysLeft(t.closing); return n !== null && n >= 0 && n <= 7; });\n  if ($(\"t-build\").checked) rows = rows.filter(t => /اشغال|أشغال|انشا|إنشا|ابنية|أبنية|طرق|مباني|بناء|تأهيل|تاهيل|مجاري|ماء/.test([t.category,t.title,(t.tags||[]).join(\" \")].join(\" \")));\n  if (q) { const nq = q.toLowerCase(); rows = rows.filter(t => [t.title,t.entity,t.ministry,t.number,t.notes,t.category,t.place].join(\" \").toLowerCase().includes(nq)); }\n  rows = sortTenders(rows);\n  const MAXR = 120;\n  const more = rows.length > MAXR ? `<div class=\"card\"><p class=\"muted\">تطلع أول ${MAXR} من ${rows.length}. ضيّق البحث أو اختار محافظة.</p></div>` : \"\";\n  box.innerHTML = rows.length ? rows.slice(0, MAXR).map(t => t.src === \"itp\" ? itpCard(t) : sheetCard(t)).join(\"\") + more : `<div class=\"card\"><p class=\"muted\">ماكو مناقصات بهذا الفلتر.</p></div>`;\n}\nfunction itpCard(t){\n  const n = daysLeft(t.closing);\n  return `<article class=\"item\">\n      <div class=\"tags\"><span class=\"tag gold\">${esc(t.gov)}</span>${t.category?`<span class=\"tag\">${esc(t.category)}</span>`:\"\"}${t.type && t.type !== \"المناقصة العامة\"?`<span class=\"tag\">${esc(t.type)}</span>`:\"\"}${t.ext?`<span class=\"tag warn\">ممدّدة ${t.ext}</span>`:\"\"}${t.rep?`<span class=\"tag info\">إعادة إعلان</span>`:\"\"}</div>\n      <h4>${esc(t.title||\"بدون عنوان\")}</h4>\n      <dl class=\"kv\"><dt>الجهة</dt><dd>${esc(t.entity||\"—\")}${t.ministry?` <span class=\"muted\">· ${esc(t.ministry)}</span>`:\"\"}</dd>${t.number?`<dt>الرقم</dt><dd>${esc(t.number)}</dd>`:\"\"}${t.cost?`<dt>الكلفة التخمينية</dt><dd>${esc(t.cost)}</dd>`:\"\"}${t.doc?`<dt>سعر الوثيقة</dt><dd>${esc(t.doc)}</dd>`:\"\"}${t.publish?`<dt>النشر</dt><dd>${esc(t.publish)}</dd>`:\"\"}</dl>\n      ${t.place?`<p class=\"note\">📍 ${esc(t.place)}</p>`:\"\"}\n      <div class=\"closing\"><span class=\"small\">الغلق: <b>${esc(t.closing||\"—\")}</b></span>${leftTag(n)}</div>\n      <div class=\"actions\"><a class=\"btn sm primary\" href=\"${esc(t.link)}\" target=\"_blank\" rel=\"noopener\">صفحة المنصة ↗</a>${/^https:\\/\\//.test(t.pdf||\"\")?`<a class=\"btn sm\" href=\"${esc(t.pdf)}\" target=\"_blank\" rel=\"noopener\">📄 الإعلان PDF</a>`:\"\"}</div>\n    </article>`;\n}\nfunction sheetCard(t){\n    const fitCls = /غير|لا /.test(t.fit||\"\") ? \"bad\" : /مؤهل/.test(t.fit||\"\") ? \"ok\" : \"info\";\n    return `<article class=\"item\">\n      <div class=\"tags\"><span class=\"tag gold\">${esc(t.gov||\"—\")}</span>${t.category?`<span class=\"tag\">${esc(t.category)}</span>`:\"\"}${t.fit?`<span class=\"tag ${fitCls}\">${esc(t.fit)}</span>`:\"\"}${t.status && t.status!==\"جديدة\"?`<span class=\"tag\">${esc(t.status)}</span>`:\"\"}</div>\n      <h4>${esc(t.title||\"بدون عنوان\")}</h4>\n      <dl class=\"kv\"><dt>الجهة</dt><dd>${esc(t.entity||\"—\")}</dd>${t.number?`<dt>الرقم</dt><dd>${esc(t.number)}</dd>`:\"\"}${t.cost?`<dt>الكلفة</dt><dd>${esc(t.cost)}</dd>`:\"\"}</dl>\n      ${t.notes?`<p class=\"note\">${esc(t.notes)}</p>`:\"\"}\n      <div class=\"closing\"><span class=\"small\">الغلق: <b>${esc(t.closing||\"—\")}</b></span>${leftTag(daysLeft(t.closing))}${/^https?:\\/\\//.test(t.link||\"\")?`<a class=\"btn sm\" href=\"${esc(t.link)}\" target=\"_blank\" rel=\"noopener\">الإعلان ↗</a>`:\"\"}</div>\n    </article>`;\n}\n$(\"t-gov\").addEventListener(\"click\", e => { const c = e.target.closest(\"[data-gov]\"); if (c) { S.tGov = c.dataset.gov; renderTenders(); } });\n[\"t-q\",\"t-open\",\"t-soon\",\"t-build\"].forEach(id => $(id).addEventListener(\"input\", renderTenders));\n$(\"t-src\").addEventListener(\"click\", e => { const c = e.target.closest(\"[data-src]\"); if (!c) return; S.tSrc = c.dataset.src; S.tGov = \"الكل\"; store(\"aqsa-tsrc\", S.tSrc);\n  if (S.tSrc === \"sheet\") loadData(\"tenders\"); else loadItp(); renderTenders(); });\n$(\"t-refresh\").addEventListener(\"click\", () => S.tSrc === \"itp\" ? loadItp(true) : loadData(\"tenders\", true));\nS.tSrc = store(\"aqsa-tsrc\") === \"sheet\" ? \"sheet\" : \"itp\";\n\nconst ST_CLS = {\"جديد\":\"bad\",\"قيد العمل\":\"info\",\"جاهز\":\"ok\",\"بانتظار موافقة المدير\":\"warn\",\"موافق عليه\":\"ok\",\"مطبوع\":\"ok\",\"مرجّع للتعديل\":\"warn\",\"ملغي\":\"\"};\nfunction renderRequests(){\n  const box = $(\"r-list\");\n  if (!S.dataOn) { box.innerHTML = `<div class=\"card\"><p class=\"muted\">حتى تطلع الطلبات هنا ضيف <b>API_KEY</b> كمتغير Secret بالوسيط.</p></div>`; return; }\n  if (!S.requests) { box.innerHTML = `<div class=\"item\"><div class=\"skeleton\"></div><div class=\"skeleton\" style=\"width:60%\"></div></div>`.repeat(3); return; }\n  $(\"r-at\").textContent = S.requestsAt ? \"انحدّث \" + ago(S.requestsAt) : \"\";\n  const all = S.requests;\n  const sts = [\"الكل\", ...new Set(all.map(r => r.status).filter(Boolean))];\n  if (!sts.includes(S.rSt)) S.rSt = \"الكل\";\n  $(\"r-st\").innerHTML = sts.map(s => `<button type=\"button\" class=\"chip\" data-st=\"${esc(s)}\" aria-pressed=\"${s===S.rSt}\">${esc(s)} <span class=\"muted\">${s===\"الكل\"?all.length:all.filter(r=>r.status===s).length}</span></button>`).join(\"\");\n  const q = $(\"r-q\").value.trim();\n  let rows = all.filter(r => S.rSt === \"الكل\" || r.status === S.rSt);\n  if (q) rows = rows.filter(r => [r.id,r.requester,r.company,r.number,r.entity,r.notes,r.type].join(\" \").includes(q));\n  box.innerHTML = rows.length ? rows.map(r => `<article class=\"item\">\n      <div class=\"tags\"><span class=\"tag ${ST_CLS[r.status]||\"\"}\">${esc(r.status||\"—\")}</span><span class=\"tag\">${esc(r.type||\"طلب\")}</span><span class=\"tag\" dir=\"ltr\">${esc(r.id)}</span></div>\n      <h4>${esc([r.company, r.number && (\"رقم \" + r.number), r.entity].filter(Boolean).join(\" · \") || (r.notes||\"\").slice(0,80) || \"طلب\")}</h4>\n      ${r.notes?`<p class=\"note\">${esc(r.notes)}</p>`:\"\"}\n      <div class=\"closing\"><span class=\"small muted\">من ${esc(r.requester||\"—\")}</span><span class=\"small muted\">${esc(String(r.created||\"\").replace(\"T\",\" \").slice(0,16))}</span></div>\n    </article>`).join(\"\") : `<div class=\"card\"><p class=\"muted\">ماكو طلبات بهذا الفلتر.</p></div>`;\n}\n$(\"r-st\").addEventListener(\"click\", e => { const c = e.target.closest(\"[data-st]\"); if (c) { S.rSt = c.dataset.st; renderRequests(); } });\n$(\"r-q\").addEventListener(\"input\", renderRequests);\n\n// ---------- clock & polling ----------\nfunction greet(){ const h = kirkukNow().h; return h < 12 ? \"صباح الخير\" : h < 18 ? \"مساء الخير\" : \"مساء النور\"; }\nfunction tickClock(){ const t = kirkukNow(); $(\"clock\").textContent = \"كركوك \" + hm(t) + \" · \" + today(); $(\"h-greet\").textContent = greet() + \" · \" + today(); }\nsetInterval(tickClock, 15000); tickClock();\nfunction poll(){ if (document.hidden || !$(\"v-gate\").hidden) return; refreshStatus().catch(()=>{}); }\nsetInterval(poll, 20000);\ndocument.addEventListener(\"visibilitychange\", () => { if (!document.hidden) { poll(); if (S.view !== \"requests\" && S.view !== \"laptop\") { loadItp(); loadData(\"tenders\"); } if (S.owner !== false && S.view !== \"tenders\" && S.view !== \"laptop\") loadData(\"requests\"); } });\n\n// ---------- 3D office (يتحمّل بس لمّا تفتحه) ----------\nlet started3D = false;\nfunction loadScript(src){ return new Promise((res, rej) => { const s = document.createElement(\"script\"); s.src = src; s.onload = res; s.onerror = rej; document.head.appendChild(s); }); }\nasync function start3D(){\n  if (started3D) return; started3D = true;\n  try {\n    await loadScript(\"https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js\");\n    await loadScript(\"https://cdn.jsdelivr.net/npm/three@0.128.0/examples/js/controls/OrbitControls.js\");\n  } catch(e) { $(\"loading3d\").textContent = \"ما تحمّل المكتب 3D، تأكد من النت.\"; started3D = false; return; }\n  $(\"loading3d\").hidden = true;\n  build3D();\n  renderStatus(); renderData();\n}\nfunction build3D(){\n// ---------- renderer ----------\nconst canvas = $(\"c\"), stage = $(\"stage\");\nconst renderer = new THREE.WebGLRenderer({canvas, antialias:true});\nrenderer.setPixelRatio(Math.min(window.devicePixelRatio||1, 2));\nrenderer.shadowMap.enabled = true;\nrenderer.shadowMap.type = THREE.PCFSoftShadowMap;\nrenderer.outputEncoding = THREE.sRGBEncoding;\nrenderer.toneMapping = THREE.ACESFilmicToneMapping;\nrenderer.toneMappingExposure = 0.8;\nconst scene = new THREE.Scene();\nscene.background = new THREE.Color(0xdfe2e5);\nconst camera = new THREE.PerspectiveCamera(52, 1, 0.05, 60);\ncamera.position.set(0.6, 1.7, 3.2);\nconst controls = new THREE.OrbitControls(camera, canvas);\ncontrols.target.set(0, 1.05, -2.0);\n// حدود النظرة العامة: تدوير محدود للمكتب من برّه\nconst LIMITS_OVERVIEW = {minDistance:1.2, maxDistance:5.6, minPolarAngle:0.9, maxPolarAngle:1.6, minAzimuthAngle:-0.75, maxAzimuthAngle:0.75};\n// حدود التجول: تقف بمحطة وتتلفت 360 درجة حوالَيك\nconst LIMITS_WALK = {minDistance:0.45, maxDistance:0.45, minPolarAngle:0.5, maxPolarAngle:1.95, minAzimuthAngle:-Infinity, maxAzimuthAngle:Infinity};\nObject.assign(controls, {enableDamping:true, enablePan:false}, LIMITS_OVERVIEW);\ncontrols.update();\n\n// ---------- helpers ----------\nfunction mat(color, o){ return new THREE.MeshStandardMaterial(Object.assign({color, roughness:.8, metalness:0}, o||{})); }\nfunction box(w,h,d,m,x,y,z,parent){ const b = new THREE.Mesh(new THREE.BoxGeometry(w,h,d), m); b.position.set(x,y,z); b.castShadow = b.receiveShadow = true; (parent||scene).add(b); return b; }\nfunction cyl(rt,rb,h,m,x,y,z,parent,seg){ const c = new THREE.Mesh(new THREE.CylinderGeometry(rt,rb,h,seg||24), m); c.position.set(x,y,z); c.castShadow = c.receiveShadow = true; (parent||scene).add(c); return c; }\nfunction canvasTex(w,h,draw){ const cv = document.createElement(\"canvas\"); cv.width = w; cv.height = h; const t = new THREE.CanvasTexture(cv); t.encoding = THREE.sRGBEncoding; t.anisotropy = 8; t.userData = {cv, ctx:cv.getContext(\"2d\"), draw}; if (draw) { draw(t.userData.ctx, w, h); t.needsUpdate = true; } return t; }\nfunction redraw(t){ t.userData.draw(t.userData.ctx, t.userData.cv.width, t.userData.cv.height); t.needsUpdate = true; }\nconst rnd = (i => () => { i = (i*16807) % 2147483647; return i/2147483647; })(42);\n\n// the company logo: sun, birds, palm island, river, citadel on its mound\nfunction drawLogo(c, cx, cy, s){\n  c.save(); c.translate(cx, cy); c.scale(s, s);\n  const sun = c.createLinearGradient(0,-120,0,10); sun.addColorStop(0,\"#e8452c\"); sun.addColorStop(.6,\"#f39a2b\"); sun.addColorStop(1,\"#ffd34d\");\n  c.fillStyle = sun; c.beginPath(); c.arc(0,10,120,Math.PI,0); c.fill();\n  c.strokeStyle = \"#3a2a20\"; c.lineWidth = 3;\n  for (const [bx,by] of [[30,-70],[50,-60],[68,-66],[86,-56]]) { c.beginPath(); c.moveTo(bx-7,by); c.quadraticCurveTo(bx-3,by-5,bx,by); c.quadraticCurveTo(bx+3,by-5,bx+7,by); c.stroke(); }\n  c.fillStyle = \"#e9a23b\"; c.beginPath(); c.moveTo(-170,30); c.lineTo(-90,-20); c.lineTo(-30,25); c.fill();\n  c.fillStyle = \"#b83a2c\"; c.beginPath(); c.moveTo(20,30); c.quadraticCurveTo(110,-10,210,35); c.lineTo(20,35); c.fill();\n  c.fillStyle = \"#c9762f\"; c.fillRect(70,-40,90,45);\n  for (let i=0;i<6;i++) c.fillRect(70+i*16,-50,9,12);\n  c.fillRect(95,-62,26,26); c.fillStyle = \"#8a4a22\"; c.fillRect(104,-30,9,14); c.fillRect(132,-28,7,10);\n  c.fillStyle = \"#3f8c3a\"; c.beginPath(); c.ellipse(-120,32,70,12,0,0,Math.PI*2); c.fill();\n  c.strokeStyle = \"#2c2420\"; c.lineWidth = 7; c.beginPath(); c.moveTo(-125,30); c.quadraticCurveTo(-118,-20,-112,-62); c.stroke();\n  c.fillStyle = \"#1f2a24\";\n  for (let k=0;k<6;k++){ const a = -Math.PI*0.95 + k*Math.PI/5.5; c.beginPath(); c.moveTo(-112,-62); c.quadraticCurveTo(-112+Math.cos(a)*30,-62+Math.sin(a)*30-10,-112+Math.cos(a)*55,-62+Math.sin(a)*45+12); c.quadraticCurveTo(-112+Math.cos(a)*30,-62+Math.sin(a)*20,-112,-62); c.fill(); }\n  const river = c.createLinearGradient(-200,0,200,60); river.addColorStop(0,\"#1f5fae\"); river.addColorStop(.5,\"#46b3e6\"); river.addColorStop(1,\"#1d3f8f\");\n  c.fillStyle = river; c.beginPath(); c.moveTo(-210,48); c.bezierCurveTo(-80,10,40,70,220,40); c.lineTo(220,58); c.bezierCurveTo(40,90,-90,30,-210,60); c.fill();\n  c.fillStyle = \"#cfe9f7\"; c.beginPath(); c.moveTo(-150,46); c.bezierCurveTo(-60,26,20,60,120,48); c.bezierCurveTo(20,66,-60,36,-150,50); c.fill();\n  c.strokeStyle = \"#c9953e\"; c.lineWidth = 4; c.beginPath(); c.moveTo(-205,64); c.lineTo(215,62); c.stroke();\n  c.restore();\n}\nfunction goldText(c, text, x, y, size, weight){\n  c.font = `${weight||700} ${size}px \"Readex Pro\", Tahoma, sans-serif`;\n  c.direction = \"rtl\"; c.textAlign = \"center\";\n  c.fillStyle = \"rgba(90,60,20,.45)\"; c.fillText(text, x+2, y+3);\n  const g = c.createLinearGradient(0,y-size,0,y); g.addColorStop(0,\"#f6dc8f\"); g.addColorStop(.5,\"#c9953e\"); g.addColorStop(1,\"#e7c06a\");\n  c.fillStyle = g; c.fillText(text, x, y);\n}\n\n// ---------- room ----------\nconst carpetTex = canvasTex(512,512,(c,w,h)=>{ c.fillStyle=\"#b9b3a8\"; c.fillRect(0,0,w,h); for (let i=0;i<26000;i++){ const v = 140+Math.floor(rnd()*70); c.fillStyle=`rgba(${v},${v-4},${v-12},.55)`; c.fillRect(rnd()*w, rnd()*h, 1.4, 1.4); } });\ncarpetTex.wrapS = carpetTex.wrapT = THREE.RepeatWrapping; carpetTex.repeat.set(5,5);\nconst floor = new THREE.Mesh(new THREE.PlaneGeometry(8,7.2), new THREE.MeshStandardMaterial({map:carpetTex, roughness:1}));\nfloor.rotation.x = -Math.PI/2; floor.receiveShadow = true; scene.add(floor);\nconst wallM = mat(0xf4f5f6,{roughness:.92});\nconst back = new THREE.Mesh(new THREE.PlaneGeometry(8,3), wallM); back.position.set(0,1.5,-3.5); back.receiveShadow = true; scene.add(back);\nconst left = new THREE.Mesh(new THREE.PlaneGeometry(7.2,3), wallM); left.rotation.y = Math.PI/2; left.position.set(-4,1.5,0.1); left.receiveShadow = true; scene.add(left);\nconst right = new THREE.Mesh(new THREE.PlaneGeometry(7.2,3), wallM); right.rotation.y = -Math.PI/2; right.position.set(4,1.5,0.1); right.receiveShadow = true; scene.add(right);\nconst ceil = new THREE.Mesh(new THREE.PlaneGeometry(8,7.2), mat(0xf7f8f9,{roughness:1})); ceil.rotation.x = Math.PI/2; ceil.position.set(0,3,0.1); scene.add(ceil);\nbox(8,.08,.02,mat(0xe7e8ea),0,.04,-3.49); box(.02,.08,7.2,mat(0xe7e8ea),-3.99,.04,.1); box(.02,.08,7.2,mat(0xe7e8ea),3.99,.04,.1);\n\n// ceiling: linear LED strips and downlights, like the real office\nconst ledOn = new THREE.MeshBasicMaterial({color:0xffffff, toneMapped:false});\nconst spotOn = new THREE.MeshBasicMaterial({color:0xcfe4ff, toneMapped:false});\nconst ledOff = new THREE.MeshBasicMaterial({color:0xb9bcc0});\nconst leds = [], downs = [];\n[[-1.6,-1.2,.55],[-1.1,.4,.55],[1.6,-.6,-.6],[2.0,1.4,-.6]].forEach(([x,z,ry])=>{ const l = new THREE.Mesh(new THREE.BoxGeometry(2.4,.015,.045), ledOn); l.position.set(x,2.99,z); l.rotation.y = ry; scene.add(l); leds.push(l); });\n[[-2.6,-2.6],[-2.1,-2.6],[-1.6,-2.6],[1.6,-2.6],[2.1,-2.6],[2.6,-2.6],[-.5,1.2],[0,1.2],[.5,1.2]].forEach(([x,z])=>{ const d = new THREE.Mesh(new THREE.CircleGeometry(.05,20), spotOn); d.rotation.x = Math.PI/2; d.position.set(x,2.985,z); scene.add(d); downs.push(d); });\n\n// ---------- feature wall ----------\nconst marbleTex = canvasTex(640,1080,(c,w,h)=>{\n  const g = c.createLinearGradient(0,0,w,h); g.addColorStop(0,\"#f3f4f5\"); g.addColorStop(1,\"#e4e6e9\"); c.fillStyle = g; c.fillRect(0,0,w,h);\n  for (let i=0;i<14;i++){ let x = rnd()*w, y = rnd()*h*.3; c.beginPath(); c.moveTo(x,y);\n    for (let k=0;k<8;k++){ x += (rnd()-.45)*110; y += 70+rnd()*90; c.lineTo(x,y); }\n    c.strokeStyle = i%3 ? \"rgba(120,124,130,.35)\" : \"rgba(196,150,60,.55)\"; c.lineWidth = .8+rnd()*2.2; c.stroke(); }\n  drawLogo(c, w/2, 300, 1.05);\n  goldText(c, NAME, w/2, 470, 84);\n  goldText(c, SUB, w/2, 535, 34, 600);\n});\nfontsReady.then(()=>redraw(marbleTex));\nconst marble = new THREE.Mesh(new THREE.PlaneGeometry(1.6,2.7), new THREE.MeshStandardMaterial({map:marbleTex, roughness:.4, metalness:0}));\nmarble.position.set(0,1.35,-3.46); scene.add(marble);\nconst warmLed = new THREE.MeshBasicMaterial({color:0xffe7b0, toneMapped:false});\nbox(.02,2.7,.02,warmLed,-.81,1.35,-3.45); box(.02,2.7,.02,warmLed,.81,1.35,-3.45); box(1.64,.02,.02,warmLed,0,2.7,-3.45);\nconst wallGlow = new THREE.PointLight(0xffe2a8,.35,2.2); wallGlow.position.set(0,2.2,-3.1); scene.add(wallGlow);\nconst walnutTex = canvasTex(256,1024,(c,w,h)=>{ c.fillStyle=\"#5d3726\"; c.fillRect(0,0,w,h); for (let i=0;i<70;i++){ const x = rnd()*w; c.strokeStyle=`rgba(${rnd()>.5?30:120},${rnd()>.5?16:70},10,.25)`; c.lineWidth=1+rnd()*3; c.beginPath(); c.moveTo(x,0); c.bezierCurveTo(x+rnd()*20-10,h*.3,x+rnd()*20-10,h*.7,x+rnd()*14-7,h); c.stroke(); } });\nconst walnutM = new THREE.MeshStandardMaterial({map:walnutTex, roughness:.45});\nconst slatM = mat(0x111214,{roughness:.75});\nfor (const s of [-1,1]) {\n  box(.7,2.7,.04,walnutM,s*1.15,1.35,-3.47);\n  box(.62,2.7,.02,mat(0x2a2c30),s*1.82,1.35,-3.48);\n  for (let i=0;i<6;i++) box(.055,2.7,.05,slatM,s*(1.55+i*.105),1.35,-3.45);\n}\n\n// ---------- manager desk ----------\nconst white = mat(0xf7f7f6,{roughness:.18});\nconst black = mat(0x1e2023,{roughness:.35});\nconst desk = new THREE.Group(); desk.position.set(0,0,-2.35); scene.add(desk);\nbox(1.9,.06,.85,white,0,.75,0,desk);\nfor (const s of [-1,1]) { box(.09,.72,.8,white,s*.9,.36,0,desk); box(.095,.72,.1,black,s*.9,.36,.2,desk); box(.095,.72,.1,black,s*.9,.36,-.2,desk); }\nbox(1.7,.5,.04,white,0,.47,.3,desk); box(.08,.5,.045,black,-.35,.47,.3,desk); box(.08,.5,.045,black,.35,.47,.3,desk);\nbox(1.3,.04,.55,white,1.55,.62,-.05,desk); box(.5,.6,.5,white,1.95,.3,-.05,desk); box(.5,.04,.04,black,1.95,.45,.21,desk);\n// executive chair (white leather)\nconst chair = new THREE.Group(); chair.position.set(0,0,-2.95); scene.add(chair);\nconst leather = mat(0xf2f1ee,{roughness:.45}), chrome = mat(0xc8ccd0,{metalness:.9,roughness:.25});\nbox(.58,.12,.55,leather,0,.5,0,chair); box(.58,.85,.12,leather,0,1.0,-.24,chair); box(.5,.14,.13,leather,0,1.45,-.25,chair);\ncyl(.03,.03,.38,chrome,0,.27,0,chair);\nfor (let i=0;i<5;i++){ const a = i*Math.PI*2/5; const leg = box(.32,.03,.04,chrome,Math.cos(a)*.15,.05,Math.sin(a)*.15,chair); leg.rotation.y = -a; }\n// desk props: wire tray, name plate, papers\nconst tray = new THREE.Group(); tray.position.set(-.55,.78,-2.45); scene.add(tray);\nfor (let i=0;i<2;i++) box(.34,.01,.26,black,0,.02+i*.08,0,tray);\nfor (const x of [-.16,.16]) box(.01,.1,.26,black,x,.05,0,tray);\nbox(.21,.003,.297,mat(0xffffff,{roughness:.9}),-.55,.88,-2.45);\nconst plateTex = canvasTex(512,128,(c,w,h)=>{ c.fillStyle=\"#1e2023\"; c.fillRect(0,0,w,h); c.direction=\"rtl\"; c.textAlign=\"center\"; c.fillStyle=\"#e9c77e\"; c.font='600 40px \"IBM Plex Sans Arabic\", Tahoma'; c.fillText(\"المدير المفوض\", w/2, 58); c.font='500 32px \"IBM Plex Sans Arabic\", Tahoma'; c.fillStyle=\"#f1f1f1\"; c.fillText(\"حسين حمود عبد\", w/2, 104); });\nfontsReady.then(()=>redraw(plateTex));\nconst plate = new THREE.Mesh(new THREE.BoxGeometry(.3,.075,.01), [black,black,black,black,new THREE.MeshStandardMaterial({map:plateTex, roughness:.3}),black]);\nplate.position.set(.05,.82,-1.96); plate.rotation.x = -.35; plate.castShadow = true; scene.add(plate);\n\n// ---------- laptop (black) ----------\nconst laptop = new THREE.Group(); laptop.position.set(.45,.78,-2.4); laptop.rotation.y = -.25; scene.add(laptop);\nconst lapM = mat(0x18191b,{roughness:.4});\nbox(.36,.02,.25,lapM,0,.01,0,laptop);\nbox(.31,.002,.11,mat(0x0e0f10),0,.021,-.03,laptop);\nconst hinge = new THREE.Group(); hinge.position.set(0,.02,-.125); hinge.rotation.x = -.3; laptop.add(hinge);\nbox(.36,.24,.012,lapM,0,.12,0,hinge);\nconst screenTex = canvasTex(640,420,null);\nlet screenState = {mode:\"home\", text:\"\"};\nscreenTex.userData.draw = (c,w,h)=>{\n  if (screenState.mode === \"off\") { c.fillStyle=\"#040404\"; c.fillRect(0,0,w,h); return; }\n  c.fillStyle=\"#eaf2fb\"; c.fillRect(0,0,w,h); c.fillStyle=\"#1d5fa8\"; c.fillRect(0,0,w,46);\n  c.direction=\"rtl\"; c.textAlign=\"center\";\n  c.fillStyle=\"#fff\"; c.font='600 24px \"IBM Plex Sans Arabic\", Tahoma'; c.fillText(\"منصة الإعلانات · أقصى الفرات\", w/2, 31);\n  if (screenState.mode === \"home\") {\n    c.fillStyle=\"#1d2124\"; c.font='700 48px \"Readex Pro\", Tahoma'; c.fillText(hm(kirkukNow()), w/2, 170);\n    c.fillStyle=\"#5f6870\"; c.font='500 24px \"IBM Plex Sans Arabic\", Tahoma'; c.fillText(\"جاهز يستلم أوامر\", w/2, 220);\n    c.fillStyle=\"#c9d9ea\"; for (let i=0;i<4;i++) c.fillRect(80, 260+i*30, w-160-(i%2)*80, 14);\n  } else {\n    c.fillStyle=\"#1d2124\"; c.font='600 34px \"IBM Plex Sans Arabic\", Tahoma'; c.fillText(screenState.text, w/2, 200);\n    if (screenState.mode === \"busy\") { const p = (performance.now()/900)%1; c.fillStyle=\"#c9d9ea\"; c.fillRect(w*.2,250,w*.6,12); c.fillStyle=\"#1d5fa8\"; c.fillRect(w*.2,250,w*.6*p,12); }\n  }\n};\nredraw(screenTex);\nconst screen = new THREE.Mesh(new THREE.PlaneGeometry(.33,.215), new THREE.MeshBasicMaterial({map:screenTex, toneMapped:false}));\nscreen.position.set(0,.125,.0066); hinge.add(screen);\n\n// ---------- printer (black multifunction on the desk return) ----------\nconst printer = new THREE.Group(); printer.position.set(1.6,.64,-2.4); printer.rotation.y = -.15; scene.add(printer);\nconst pBody = mat(0x1c1d20,{roughness:.4});\nbox(.44,.2,.38,pBody,0,.1,0,printer);\nbox(.42,.02,.33,mat(0x2a2c30,{roughness:.25}),0,.21,-.01,printer);\nbox(.3,.035,.04,mat(0x0b0b0c),0,.075,.19,printer);\nbox(.16,.05,.01,mat(0x2a2c30),-.1,.15,.191,printer);\nconst ledM = new THREE.MeshBasicMaterial({color:0x2fbf71}); const led = new THREE.Mesh(new THREE.CircleGeometry(.008,12), ledM); led.position.set(.17,.15,.1915); printer.add(led);\n[0x111111,0x16a3d9,0xd8318a,0xf2d22e].forEach((col,i)=> box(.03,.07,.02,mat(col,{roughness:.3}),.23,.06+0*i,.12-i*.035,printer));\nbox(.22,.12,.01,mat(0xfbfbfb),0,.27,-.17,printer).rotation.x = -.35;\nconst paperM = mat(0xfdfdfb,{roughness:.9});\nconst printedTex = canvasTex(210,297,(c,w,h)=>{ c.fillStyle=\"#fdfdfb\"; c.fillRect(0,0,w,h); drawLogo(c,w/2,40,.16); c.direction=\"rtl\"; c.textAlign=\"center\"; c.fillStyle=\"#7a5a1e\"; c.font='700 15px \"Readex Pro\", Tahoma'; c.fillText(NAME+\" \"+SUB, w/2, 66); c.fillStyle=\"#c9953e\"; c.fillRect(20,74,w-40,1.5); c.fillStyle=\"#666\"; for (let i=0;i<11;i++) c.fillRect(24+(i%3)*8, 96+i*14, w-60-(i%4)*14, 4); c.fillStyle=\"#333\"; c.font='500 11px Tahoma'; c.fillText(\"صفحة تجربة\", w/2, h-20); });\nfontsReady.then(()=>redraw(printedTex));\nconst paper = new THREE.Mesh(new THREE.BoxGeometry(.21,.002,.297), [paperM,paperM,new THREE.MeshStandardMaterial({map:printedTex, roughness:.9}),paperM,paperM,paperM]);\npaper.castShadow = true; paper.visible = false; printer.add(paper);\nlet printAnim = null;\n\n// ---------- flags ----------\nfunction flagTex(kind){ return canvasTex(512,768,(c,w,h)=>{\n  if (kind === \"iraq\") {\n    c.fillStyle=\"#ce1126\"; c.fillRect(0,0,w,h/3); c.fillStyle=\"#ffffff\"; c.fillRect(0,h/3,w,h/3); c.fillStyle=\"#111\"; c.fillRect(0,2*h/3,w,h/3);\n    c.fillStyle=\"#007a3d\"; c.direction=\"rtl\"; c.textAlign=\"center\"; c.font='700 120px \"Readex Pro\", Tahoma'; c.fillText(\"الله أكبر\", w/2, h/2+42);\n  } else {\n    c.fillStyle=\"#fbfbfa\"; c.fillRect(0,0,w,h); drawLogo(c,w/2,250,.95); goldText(c,NAME,w/2,430,92); goldText(c,SUB,w/2,500,40,600);\n  }\n  c.fillStyle=\"#d4a640\"; c.fillRect(0,h-26,w,26); for (let x=0;x<w;x+=10){ c.fillRect(x,h-26,5,26); }\n}); }\nconst goldM = mat(0xc9a050,{metalness:.85,roughness:.28});\nfunction makeFlag(kind, x, z, ry, side){\n  const g = new THREE.Group(); g.position.set(x,0,z); g.rotation.y = ry; scene.add(g);\n  cyl(.17,.2,.04,goldM,0,.02,0,g,32); cyl(.015,.015,2.25,goldM,0,1.14,0,g); const tip = new THREE.Mesh(new THREE.SphereGeometry(.035,16,12), goldM); tip.position.y = 2.29; g.add(tip);\n  const geo = new THREE.PlaneGeometry(.62,1.25,24,1); const pos = geo.attributes.position;\n  for (let i=0;i<pos.count;i++){ let u = (pos.getX(i)+.31)/.62; if (side < 0) u = 1-u; pos.setZ(i, Math.sin(u*Math.PI*3.2)*.045*u); }\n  geo.computeVertexNormals();\n  const cloth = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({map:flagTex(kind), roughness:.75, side:THREE.DoubleSide}));\n  cloth.position.set(side*.325,1.55,0); cloth.castShadow = true; g.add(cloth);\n  return g;\n}\nmakeFlag(\"iraq\", 2.35, -3.15, Math.PI*.1, 1);\nmakeFlag(\"company\", -2.35, -3.15, -Math.PI*.1, -1);\n\n// ---------- seating: white sofas, black side table, glass table ----------\nfunction sofa(seats, x, z, ry){\n  const g = new THREE.Group(); g.position.set(x,0,z); g.rotation.y = ry; scene.add(g);\n  const w = seats*.68+.3, sm = mat(0xf5f5f3,{roughness:.5}), feet = mat(0x5a3524,{roughness:.6});\n  box(w,.32,.85,sm,0,.3,0,g); box(w,.45,.18,sm,0,.68,-.34,g);\n  for (const s of [-1,1]) box(.17,.32,.85,sm,s*(w/2-.085),.6,0,g);\n  for (let i=0;i<seats;i++) box(.64,.1,.62,sm,(i-(seats-1)/2)*.66,.5,.06,g);\n  for (const sx of [-1,1]) for (const sz of [-1,1]) box(.05,.12,.05,feet,sx*(w/2-.08),.06,sz*.36,g);\n  return g;\n}\nsofa(3, 3.45, .55, -Math.PI/2);\nsofa(1, 3.3, -1.55, -Math.PI/2);\nconst st = new THREE.Group(); st.position.set(3.45,0,-.75); scene.add(st);\nbox(.36,.02,.36,black,0,.5,0,st); for (const sx of [-1,1]) for (const sz of [-1,1]) { const l = box(.015,.5,.015,black,sx*.15,.25,sz*.15,st); l.rotation.z = sx*.08; }\nconst gt = new THREE.Group(); gt.position.set(1.2,0,-.3); scene.add(gt);\nconst glass = new THREE.Mesh(new THREE.CylinderGeometry(.6,.6,.015,48), new THREE.MeshStandardMaterial({color:0xa9d6da, roughness:.05, metalness:.2, transparent:true, opacity:.5})); glass.scale.z = .7; glass.position.y = .45; gt.add(glass);\nfor (let i=0;i<4;i++){ const petal = new THREE.Mesh(new THREE.SphereGeometry(.2,20,14), mat(0xf7f7f6,{roughness:.3})); const a = i*Math.PI/2+.4; petal.scale.set(1,.05,.55); petal.position.set(Math.cos(a)*.18,.03,Math.sin(a)*.12); petal.rotation.y = -a; petal.castShadow = true; gt.add(petal); }\ncyl(.05,.08,.42,mat(0xf7f7f6,{roughness:.3}),0,.24,0,gt);\nconst basket = cyl(.11,.08,.08,goldM,0,.5,0,gt); basket.material = mat(0xd9b25a,{metalness:.6,roughness:.4});\nfor (let i=0;i<9;i++){ const sw = new THREE.Mesh(new THREE.SphereGeometry(.025,10,8), mat([0xe94b3c,0x2f80ed,0x27ae60,0xf2c94c][i%4],{roughness:.3})); sw.position.set(Math.cos(i)*.06,.55,Math.sin(i)*.06); gt.add(sw); }\n\n// ---------- TV on the right wall (shows Kirkuk time and the day's brief) ----------\nconst tvTex = canvasTex(800,450,null);\ntvTex.userData.draw = (c,w,h)=>{\n  const g = c.createLinearGradient(0,0,0,h); g.addColorStop(0,\"#163f73\"); g.addColorStop(1,\"#0d2747\"); c.fillStyle=g; c.fillRect(0,0,w,h);\n  c.direction=\"rtl\"; c.textAlign=\"right\";\n  c.fillStyle=\"#e9c77e\"; c.font='700 40px \"Readex Pro\", Tahoma'; c.fillText(NAME, w-40, 70);\n  c.fillStyle=\"#cfe0f0\"; c.font='500 26px \"IBM Plex Sans Arabic\", Tahoma'; c.fillText(today(), w-40, 112);\n  c.textAlign=\"left\"; c.fillStyle=\"#ffffff\"; c.font='700 110px \"Readex Pro\", Tahoma'; c.fillText(hm(kirkukNow()), 40, 140);\n  c.textAlign=\"right\"; c.fillStyle=\"#9fc0e2\"; c.font='600 26px \"IBM Plex Sans Arabic\", Tahoma'; c.fillText(\"نشرة المناقصات توصل على البوت كل صبح\", w-40, 230);\n  c.fillStyle=\"rgba(255,255,255,.12)\"; for (let i=0;i<4;i++) c.fillRect(40, 265+i*42, w-80, 30);\n  c.fillStyle=\"#e9c77e\"; c.font='500 20px \"IBM Plex Sans Arabic\", Tahoma';\n  [\"بغداد\",\"الأنبار\",\"نينوى\",\"كركوك\"].forEach((g2,i)=>{ c.fillText(g2, w-56, 287+i*42); });\n};\nredraw(tvTex);\nconst tv = new THREE.Group(); tv.position.set(3.97,1.75,-.7); tv.rotation.y = -Math.PI/2; scene.add(tv);\nbox(1.15,.67,.04,mat(0x0c0c0d,{roughness:.3}),0,0,0,tv);\nconst tvScreen = new THREE.Mesh(new THREE.PlaneGeometry(1.1,.62), new THREE.MeshBasicMaterial({map:tvTex, toneMapped:false})); tvScreen.position.z = .021; tv.add(tvScreen);\nconst frame = new THREE.Group(); frame.position.set(3.98,1.85,1.3); frame.rotation.y = -Math.PI/2; scene.add(frame);\nbox(.36,.46,.02,mat(0x141414),0,0,0,frame); box(.3,.4,.005,mat(0x6b6f74,{roughness:.6}),0,0,.012,frame);\n\n// ---------- project posters on the left wall ----------\nconst posters = new THREE.Group(); posters.position.set(-3.98,1.75,-.6); posters.rotation.y = Math.PI/2; scene.add(posters);\n[\"مشروع النقل العام\",\"مشروع بناية مدرسة\",\"مشروع تأهيل طرق\",\"مشروع مجمع سكني\"].forEach((t,i)=>{\n  const tex = canvasTex(360,520,(c,w,h)=>{ c.fillStyle=\"#151719\"; c.fillRect(0,0,w,h);\n    const sky = c.createLinearGradient(0,30,0,300); sky.addColorStop(0,[\"#6aa6d8\",\"#d98c4a\",\"#7fb1d6\",\"#5d8fc4\"][i]); sky.addColorStop(1,\"#e7e1d4\"); c.fillStyle=sky; c.fillRect(24,24,w-48,280);\n    c.fillStyle=\"#8b8f94\"; c.fillRect(60,170+i*6,w-120,134-i*6); c.fillStyle=\"#4a4d52\"; for (let k=0;k<6;k++) c.fillRect(76+k*36,190+i*6,22,26);\n    c.direction=\"rtl\"; c.textAlign=\"center\"; c.fillStyle=\"#e9c77e\"; c.font='700 30px \"Readex Pro\", Tahoma'; c.fillText(t, w/2, 360);\n    c.fillStyle=\"#bfc3c7\"; c.font='500 20px \"IBM Plex Sans Arabic\", Tahoma'; c.fillText(NAME+\" \"+SUB, w/2, 400);\n    c.strokeStyle=\"#c9953e\"; c.lineWidth=3; c.strokeRect(10,10,w-20,h-20); });\n  fontsReady.then(()=>redraw(tex));\n  const p = new THREE.Mesh(new THREE.PlaneGeometry(.5,.72), new THREE.MeshStandardMaterial({map:tex, roughness:.35}));\n  p.position.set(-1.05+i*.7,0,0); posters.add(p);\n});\n\n// ---------- lighting ----------\nconst hemi = new THREE.HemisphereLight(0xf7fbff, 0xb9b1a4, .55); scene.add(hemi);\nconst amb = new THREE.AmbientLight(0xffffff, .25); scene.add(amb);\nconst key = new THREE.DirectionalLight(0xf2f7ff, .55); key.position.set(1.5,6,2.5); key.target.position.set(0,0,-1.5); scene.add(key.target);\nkey.castShadow = true; key.shadow.mapSize.set(2048,2048); Object.assign(key.shadow.camera,{left:-5,right:5,top:5,bottom:-5,near:.5,far:14}); key.shadow.bias = -.0005; scene.add(key);\nconst fillA = new THREE.PointLight(0xe8f1ff,.35,7); fillA.position.set(-2,2.8,-1); scene.add(fillA);\nconst fillB = new THREE.PointLight(0xe8f1ff,.35,7); fillB.position.set(2,2.8,0); scene.add(fillB);\nlet lightsOn = true;\nfunction setLights(on){\n  lightsOn = on;\n  leds.forEach(l => l.material = on ? ledOn : ledOff); downs.forEach(d => d.material = on ? spotOn : ledOff);\n  hemi.intensity = on ? .55 : .14; amb.intensity = on ? .25 : .05; key.intensity = on ? .55 : .06; fillA.intensity = fillB.intensity = on ? .35 : 0;\n  wallGlow.intensity = on ? .35 : .9;\n  scene.background.set(on ? 0xdfe2e5 : 0x1a1c1f);\n}\n\n\n// ---------- live screens: laptop shows its real state, the TV shows the tenders ----------\nlet laptopLine = {cls:\"\", text:\"\"};\nlet tvData = {open:0, soon:0, top:[]};\nscreenTex.userData.draw = (c,w,h)=>{\n  if (screenState.mode === \"off\") { c.fillStyle=\"#040404\"; c.fillRect(0,0,w,h); return; }\n  c.fillStyle=\"#eaf2fb\"; c.fillRect(0,0,w,h); c.fillStyle=\"#1d5fa8\"; c.fillRect(0,0,w,46);\n  c.direction=\"rtl\"; c.textAlign=\"center\";\n  c.fillStyle=\"#fff\"; c.font='600 24px \"IBM Plex Sans Arabic\", Tahoma'; c.fillText(\"برنامج المكتب · أقصى الفرات\", w/2, 31);\n  if (screenState.mode === \"home\") {\n    c.fillStyle=\"#1d2124\"; c.font='700 48px \"Readex Pro\", Tahoma'; c.fillText(hm(kirkukNow()), w/2, 170);\n    c.fillStyle = laptopLine.cls === \"on\" ? \"#23845a\" : laptopLine.cls === \"off\" ? \"#b8443a\" : \"#5f6870\";\n    c.font='600 26px \"IBM Plex Sans Arabic\", Tahoma'; c.fillText(laptopLine.text || \"…\", w/2, 225);\n    c.fillStyle=\"#c9d9ea\"; for (let i=0;i<3;i++) c.fillRect(80, 275+i*30, w-160-(i%2)*80, 14);\n  } else {\n    c.fillStyle=\"#1d2124\"; c.font='600 34px \"IBM Plex Sans Arabic\", Tahoma'; c.fillText(screenState.text, w/2, 200);\n    if (screenState.mode === \"busy\") { const p = (performance.now()/900)%1; c.fillStyle=\"#c9d9ea\"; c.fillRect(w*.2,250,w*.6,12); c.fillStyle=\"#1d5fa8\"; c.fillRect(w*.2,250,w*.6*p,12); }\n  }\n};\ntvTex.userData.draw = (c,w,h)=>{\n  const g = c.createLinearGradient(0,0,0,h); g.addColorStop(0,\"#163f73\"); g.addColorStop(1,\"#0d2747\"); c.fillStyle=g; c.fillRect(0,0,w,h);\n  c.direction=\"rtl\"; c.textAlign=\"right\";\n  c.fillStyle=\"#e9c77e\"; c.font='700 40px \"Readex Pro\", Tahoma'; c.fillText(NAME, w-40, 70);\n  c.fillStyle=\"#cfe0f0\"; c.font='500 26px \"IBM Plex Sans Arabic\", Tahoma'; c.fillText(today(), w-40, 112);\n  c.textAlign=\"left\"; c.fillStyle=\"#ffffff\"; c.font='700 100px \"Readex Pro\", Tahoma'; c.fillText(hm(kirkukNow()), 40, 130);\n  c.textAlign=\"right\"; c.fillStyle=\"#9fc0e2\"; c.font='600 28px \"IBM Plex Sans Arabic\", Tahoma';\n  c.fillText(`مناقصات مفتوحة: ${tvData.open} · تغلق خلال أسبوع: ${tvData.soon}`, w-40, 200);\n  tvData.top.slice(0,5).forEach((t,i)=>{\n    c.fillStyle=\"rgba(255,255,255,.10)\"; c.fillRect(40, 228+i*42, w-80, 34);\n    c.fillStyle=\"#e9c77e\"; c.font='600 20px \"IBM Plex Sans Arabic\", Tahoma'; c.textAlign=\"right\"; c.fillText(String(t.gov||\"\"), w-56, 252+i*42);\n    c.fillStyle=\"#ffffff\"; c.font='500 20px \"IBM Plex Sans Arabic\", Tahoma'; c.fillText(String(t.title||t.entity||\"\").slice(0,38), w-170, 252+i*42);\n    c.textAlign=\"left\"; c.fillStyle=\"#cfe0f0\"; c.fillText(String(t.closing||\"\"), 56, 252+i*42);\n  });\n};\nredraw(screenTex); redraw(tvTex);\n\n// ---------- hotspots: كل نقطة تودّي للقسم الحقيقي ----------\nconst HOT = {\n  laptop:{name:\"اللابتوب\", at:new THREE.Vector3(.45,1.12,-2.42), obj:laptop, act:()=>go(\"laptop\")},\n  printer:{name:\"الطابعة\", at:new THREE.Vector3(1.6,1.0,-2.4), obj:printer, act:()=>{ go(\"laptop\"); }},\n  tv:{name:\"المناقصات\", at:new THREE.Vector3(3.9,2.2,-.7), obj:tv, act:()=>go(\"tenders\")},\n  tray:{name:\"الطلبات\", at:new THREE.Vector3(-.55,1.0,-2.45), obj:tray, act:()=>go(\"requests\")},\n  logo:{name:\"الرئيسية\", at:new THREE.Vector3(0,2.45,-3.4), obj:marble, act:()=>go(\"home\")},\n  projects:{name:\"الأرشيف\", at:new THREE.Vector3(-3.9,2.25,-.6), obj:posters, act:()=>window.open(ARCHIVE, \"_blank\", \"noopener\")},\n  lights:{name:\"الإضاءة\", at:new THREE.Vector3(-1.1,2.85,.4), obj:leds[1], act:()=>setLights(!lightsOn)}\n};\nconst spotsEl = $(\"spots\");\nObject.entries(HOT).forEach(([k,h])=>{\n  const b = document.createElement(\"button\"); b.type = \"button\"; b.className = \"spot\"; b.textContent = h.name;\n  b.addEventListener(\"click\", h.act); spotsEl.appendChild(b); h.el = b;\n  h.obj.traverse(o => { o.userData.hot = k; });\n});\nconst pickables = []; Object.values(HOT).forEach(h => h.obj.traverse(o => { if (o.isMesh) pickables.push(o); }));\nconst ray = new THREE.Raycaster(), ptr = new THREE.Vector2(); let down = null;\nfunction pick(e){ const r = canvas.getBoundingClientRect(); ptr.set(((e.clientX-r.left)/r.width)*2-1, -((e.clientY-r.top)/r.height)*2+1); ray.setFromCamera(ptr,camera); const hit = ray.intersectObjects(pickables,false)[0]; return hit ? hit.object.userData.hot : null; }\ncanvas.addEventListener(\"pointerdown\", e => down = {x:e.clientX,y:e.clientY});\ncanvas.addEventListener(\"pointerup\", e => { if (!down) return; const mv = Math.hypot(e.clientX-down.x,e.clientY-down.y); down = null; if (!walking && mv < 6) { const k = pick(e); if (k) HOT[k].act(); } });\ncanvas.addEventListener(\"pointermove\", e => { if (e.pointerType === \"mouse\" && !down) canvas.style.cursor = walking ? \"grab\" : (pick(e) ? \"pointer\" : \"grab\"); });\n$(\"t-lights\").addEventListener(\"click\", ()=>{ setLights(!lightsOn); $(\"t-lights\").classList.toggle(\"on\", !lightsOn); });\n\nlet tween = null;\nfunction glideTo(pos, tgt, dur){ tween = {t0:performance.now(), dur:reduced?1:(dur||900), fp:camera.position.clone(), ft:controls.target.clone(), tp:pos.clone(), tt:tgt.clone()}; }\nconst HOME_VIEW = [[.6,1.7,3.2],[0,1.05,-2]];\n\n// ---------- walk / 360 tour ----------\nconst EYE = 1.55;\nconst STANDS = [\n  {name:\"قدام مكتب المدير\", pos:[0,EYE,-0.6],  look:[0,1.4,-3.2]},\n  {name:\"جنب الطابعة\",     pos:[1.7,EYE,-1.4], look:[1.6,0.9,-2.5]},\n  {name:\"ركن الجلسة\",       pos:[2.6,EYE,0.4],  look:[0,1.3,-2.5]},\n  {name:\"وسط الغرفة\",       pos:[0,EYE,0.8],    look:[0,1.45,-3.3]},\n  {name:\"جنب الأرشيف\",      pos:[-2.6,EYE,-0.2],look:[-3.7,1.7,-0.6]}\n];\nlet walking = false, standIx = 0;\nconst PIVOT = 0.45;\nfunction gotoStand(i){\n  standIx = (i + STANDS.length) % STANDS.length;\n  const s = STANDS[standIx];\n  const pos = new THREE.Vector3(...s.pos), look = new THREE.Vector3(...s.look);\n  const pivot = pos.clone().add(look.clone().sub(pos).normalize().multiplyScalar(PIVOT));\n  glideTo(pos, pivot, 1100);\n  $(\"hint\").textContent = \"📍 \" + s.name + \" · اسحب حتى تتلفت 360°\";\n}\nfunction setWalk(on){\n  walking = on;\n  $(\"t-walk\").classList.toggle(\"on\", on); $(\"t-walk\").textContent = on ? \"⤴️ النظرة العامة\" : \"🚶 تجول 360\";\n  $(\"t-next\").hidden = !on;\n  Object.values(HOT).forEach(h => h.el.hidden = on);\n  if (on){ Object.assign(controls, LIMITS_WALK); gotoStand(0); }\n  else { Object.assign(controls, LIMITS_OVERVIEW); glideTo(new THREE.Vector3(...HOME_VIEW[0]), new THREE.Vector3(...HOME_VIEW[1])); $(\"hint\").textContent = \"اسحب حتى تتلفت · اضغط على أي شي مأشر\"; }\n}\n$(\"t-walk\").addEventListener(\"click\", ()=> setWalk(!walking));\n$(\"t-next\").addEventListener(\"click\", ()=> gotoStand(standIx + 1));\n\n// ---------- reactions to real commands ----------\nfunction setScreen(mode, text){ screenState = {mode, text:text||\"\"}; redraw(screenTex); }\nfunction printOnce(){ setScreen(\"busy\",\"جاري الطباعة…\"); ledM.color.set(0x2c6fae); printAnim = {t0:performance.now()+500, dur:reduced?10:2200}; paper.visible = false; }\nconst CMD_SCREEN = {lock:\"🔒 الشاشة مقفولة\", sleep:\"🌙 نايم\", restart:\"🔄 إعادة تشغيل…\", shutdown:\"⏻ دا ينطفي…\", status:\"💻 تقرير الحالة…\", docs:\"⏰ فحص المستمسكات…\", text:\"📩 رسالة وصلت\"};\n\n// ---------- loop (يشتغل بس وكت القسم مفتوح) ----------\nfunction resize(){ const w = stage.clientWidth, h = stage.clientHeight; if (!w||!h) return; renderer.setSize(w,h,false); camera.aspect = w/h; camera.updateProjectionMatrix(); }\nnew ResizeObserver(resize).observe(stage); resize();\nconst v3 = new THREE.Vector3();\nlet lastMin = -1, running = false;\nfunction tick(now){\n  if (!running) return;\n  if (tween) { const k = Math.min(1,(now-tween.t0)/tween.dur), e = k<.5?2*k*k:1-Math.pow(-2*k+2,2)/2;\n    camera.position.lerpVectors(tween.fp,tween.tp,e); controls.target.lerpVectors(tween.ft,tween.tt,e); if (k>=1) tween = null; }\n  if (printAnim) { const k = (now-printAnim.t0)/printAnim.dur;\n    if (k >= 0) { paper.visible = true; const e = Math.min(1,k); paper.position.set(0,.08,.03+.27*e); paper.rotation.x = -.05*e; }\n    if (k >= 1) { printAnim = null; ledM.color.set(0x2fbf71); setScreen(\"done\",\"انرسلت للطابعة ✓\"); setTimeout(()=>setScreen(\"home\"), 2500); } }\n  if (screenState.mode === \"busy\") redraw(screenTex);\n  const t = kirkukNow();\n  if (t.m !== lastMin) { lastMin = t.m; redraw(tvTex); if (screenState.mode === \"home\") redraw(screenTex); }\n  controls.update();\n  renderer.render(scene,camera);\n  const r = canvas.getBoundingClientRect();\n  if (!walking) Object.values(HOT).forEach(h=>{ v3.copy(h.at).project(camera); const vis = v3.z < 1 && Math.abs(v3.x) < 1.02 && Math.abs(v3.y) < 1.02;\n    h.el.hidden = !vis; if (vis) h.el.style.transform = `translate(${(v3.x*.5+.5)*r.width}px,${(-v3.y*.5+.5)*r.height}px) translate(-50%,-50%)`; });\n  requestAnimationFrame(tick);\n}\nfontsReady.then(()=>{ redraw(screenTex); redraw(tvTex); });\n\nwindow.__office3d = {\n  active(on){ if (on && !running) { running = true; resize(); requestAnimationFrame(tick); } else if (!on) running = false; },\n  status(st){ laptopLine = st; if (screenState.mode === \"home\") redraw(screenTex); },\n  tenders(open, soon, top){ tvData = {open, soon, top}; redraw(tvTex); },\n  cmd(c){ if (c === \"print\") return printOnce(); const s = CMD_SCREEN[c]; if (s) { setScreen(\"done\", s); setTimeout(()=>setScreen(\"home\"), 3000); } }\n};\nwindow.__office3d.active(document.body.classList.contains(\"o3d\") && (S.view === \"office3d\" || innerWidth > 760));\n}\n\n// ---------- start ----------\nif (LIVE && !getPin()) showGate();\nelse {\n  // الحالة أول (تعرّفنا إذا الرمز للمدير) وبعدين القسم\n  const want = VIEWS.includes(location.hash.slice(1)) ? location.hash.slice(1) : \"office3d\";\n  refreshStatus().catch(()=>{}).finally(() => go(S.owner === false ? \"tenders\" : want));\n}\n})();\n<\/script>\n</body>\n</html>\n";

const FEED_MAX = 30;
const UPLOAD_MAX = 15 * 1024 * 1024; // رفع base64 بطلب واحد (نفس حد البوت)
const BIG_MAX = 150 * 1024 * 1024;    // الملف المقطّع من الموقع
const PART_MAX = 20 * 1024 * 1024;    // KV حده 25 ميغا للقيمة
const PART_COUNT = Math.ceil(BIG_MAX / PART_MAX);
const BAD_PIN_LIMIT = 10;

const OFFICE_CMDS = {
  print: '🖨️ اطبع صفحة تجربة',
  printfile: '🖨️ اطبع ملف',
  tender: '📦 مناقصة جديدة',
  shutdown: '⏻ طفّي اللابتوب',
  restart: '🔄 إعادة تشغيل اللابتوب',
  wake: '💡 شغّل اللابتوب',
  sleep: '🌙 نوّم اللابتوب',
  lock: '🔒 اقفل الشاشة',
  text: '✍️ أمر مكتوب',
  docs: '⏰ فحص المستمسكات',
  status: '💻 تقرير حالة اللابتوب'
};

// أوامر يكدر البوت يدزها للابتوب
const PUSH_CMDS = ['print', 'shutdown', 'restart', 'sleep', 'lock', 'text', 'printfile', 'tender', 'docs', 'status'];
const FILE_CMDS = ['printfile', 'tender'];
const PC_OPS = ['roots', 'ls', 'find', 'get', 'put', 'mkdir', 'copy', 'pdf', 'print', 'tender', 'check', 'docs',
  'status', 'printers', 'zip', 'log', 'office'];
// الأوامر الحساسة: وصفها يطلع لصاحب البوت قبل الموافقة
const APPROVE_OPS = {
  install: 'تنصيب برنامج من القائمة المسموحة',
  default_printer: 'تغيير الطابعة الافتراضية',
  clear_queue: 'إلغاء أوراق عالقة بطابور الطباعة',
  close_word: 'سد Word (إذا علگ) — أي ملف مو محفوظ يروح',
  screenshot: 'صورة لشاشة اللابتوب',
  wake_time: 'تغيير وقت تصحية اللابتوب اليومي',
  open_url: 'فتح رابط بالمتصفح على اللابتوب',
  update: 'تحديث برنامج المكتب (حزمة موقّعة برمز التحديث، والقديمة تنحفظ)'
};
const APPROVAL_TTL = 3600;
const DAY = 24 * 3600;
const FILE_TTL = 3 * 24 * 3600; // ملف الطباعة ينمسح من KV وحده بعد 3 أيام إذا ما انسحب

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === '/office' || url.pathname === '/office/') {
      return new Response(OFFICE_HTML, {
        headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' }
      });
    }
    if (url.pathname === '/office/cmd') return officeCommand(request, env);
    if (url.pathname === '/office/api') return officeApi(request, env);
    if (url.pathname === '/office/upload') return officeUpload(request, env);
    if (url.pathname === '/office/part') return officePart(request, env, url);
    if (url.pathname === '/office/commit') return officeCommit(request, env);
    if (url.pathname === '/office/data') return officeData(request, env, url);
    if (url.pathname === '/office/itp') {
      if (!botOk(request, env)) return new Response('forbidden', { status: 403 });
      return itpData(env, false);
    }
    if (url.pathname === '/office/poll') return officePoll(request, env, url);
    if (url.pathname === '/office/done') return officeDone(request, env);
    if (url.pathname === '/office/status') return officeStatus(request, env);
    if (url.pathname === '/office/push') return officePush(request, env);
    if (url.pathname === '/office/file') return officeFile(request, env, url, ctx);
    if (url.pathname.startsWith('/pc/')) return pcRoute(request, env, url);
    if (request.method !== 'POST') {
      return new Response('Aqsa bot relay is running', { status: 200 });
    }
    // تلغرام يرسل الرمز السري بهذا الهيدر (ينضبط بـ setWebhook)، فنرفض أي طلب ثاني
    if (request.headers.get('X-Telegram-Bot-Api-Secret-Token') !== env.TG_SECRET) {
      return new Response('forbidden', { status: 403 });
    }
    const body = await request.text();
    // ضغطة زر «اطبع» تحت رسالة اللابتوب: نعالجها هنا، ما تروح لـ Apps Script
    if (body.indexOf('"pcpr:') >= 0) {
      const handled = await printButton(env, body);
      if (handled) return new Response('ok', { status: 200 });
    }
    // موافقة صاحب البوت على أمر حساس
    if (body.indexOf('"pcok:') >= 0 || body.indexOf('"pcno:') >= 0) {
      const handled = await approvalButton(env, body);
      if (handled) return new Response('ok', { status: 200 });
    }
    const target = env.GAS_URL + (env.GAS_URL.includes('?') ? '&' : '?') + 'tg=' + encodeURIComponent(env.TG_SECRET);
    // Apps Script ينفّذ doPost قبل ما يرد بالتحويل، فما نحتاج نتبع التحويل
    ctx.waitUntil(fetch(target, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: body,
      redirect: 'manual'
    }));
    return new Response('ok', { status: 200 });
  },

  // Cron Trigger (Settings → Triggers → Cron: */5 * * * *): ينبّه صاحب البوت إذا اللابتوب انقطع
  async scheduled(event, env, ctx) {
    ctx.waitUntil(checkLaptop(env));
    ctx.waitUntil(syncItp(env, false).catch(e => console.log('itp sync failed', e)));
  }
};

const OFFLINE_AFTER = 10 * 60 * 1000; // النبضة كل 3 دقايق، فـ 10 دقايق بدون نبضة = انقطع

/** اللابتوب سكت أكثر من 10 دقايق: رسالة وحدة بس (والرجوع ينبّه بـ officePoll). */
async function checkLaptop(env) {
  if (!env.OFFICE_KV) return;
  const seen = Number((await env.OFFICE_KV.get('seen')) || 0);
  if (!seen || Date.now() - seen < OFFLINE_AFTER) return;
  if (await env.OFFICE_KV.get('offline')) return;
  await env.OFFICE_KV.put('offline', String(seen));
  const when = new Date(seen).toLocaleString('ar-IQ', { timeZone: 'Asia/Baghdad', hour: '2-digit', minute: '2-digit', day: 'numeric', month: 'numeric' });
  await tellOwner(env, '🔴 اللابتوب انقطع (آخر اتصال ' + when + ').\nيا مطفي، يا نايم، يا الإنترنت مقطوع، يا الشاحن مفصول.\nالأوامر تنتظر وتتنفذ أول ما يرجع.');
}

async function officeCommand(request, env) {
  if (request.method !== 'POST') return new Response('method', { status: 405 });
  if (!env.OFFICE_PIN || !env.TG_TOKEN || !env.OWNER_ID) return new Response('office not configured', { status: 503 });
  let data;
  try { data = await request.json(); } catch (e) { return new Response('bad json', { status: 400 }); }
  const gate = await pinGate(request, env, data && data.pin);
  if (gate) return gate;
  const deniedCmd = laptopDenied(env, data.pin);
  if (deniedCmd) return deniedCmd;
  const title = OFFICE_CMDS[data.cmd];
  if (!title) return new Response('unknown command', { status: 400 });
  const extra = typeof data.text === 'string' && data.cmd === 'text' ? '\n' + data.text.slice(0, 300) : '';
  const time = new Date().toLocaleTimeString('en-GB', { timeZone: 'Asia/Baghdad', hour: '2-digit', minute: '2-digit' });
  // الأمر يروح لطابور اللابتوب (إذا KV مربوط) ورسالة تلغرام بنفس الوقت
  if (env.OFFICE_KV && data.cmd !== 'wake') {
    await enqueue(env, { cmd: data.cmd, text: data.cmd === 'text' ? String(data.text || '').slice(0, 300) : '' });
    await addFeed(env, 'cmd', '🌐 ' + title + (extra ? ':' + extra.replace('\n', ' ') : ''));
  }
  const ok = await tellOwner(env, '🖥️ الموقع\n' + title + extra + '\n🕒 ' + time);
  return new Response(ok ? 'ok' : 'telegram error', { status: ok ? 200 : 502 });
}

function pinOk(request, env) {
  return !!env.OFFICE_PIN && request.headers.get('X-Office-Pin') === env.OFFICE_PIN;
}

function botOk(request, env) {
  return !!env.TG_SECRET && request.headers.get('X-Bot-Secret') === env.TG_SECRET;
}

async function enqueue(env, cmd) {
  const q = JSON.parse((await env.OFFICE_KV.get('queue')) || '[]');
  cmd.id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  q.push(cmd);
  await env.OFFICE_KV.put('queue', JSON.stringify(q.slice(-20)));
  return cmd.id;
}

async function tg(env, method, payload) {
  const res = await fetch('https://api.telegram.org/bot' + env.TG_TOKEN + '/' + method, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  return res.ok;
}

function tellChat(env, chatId, text, markup) {
  // رسالة تلغرام حدها 4096 حرف
  const payload = { chat_id: chatId, text: String(text).slice(0, 4000) };
  if (markup) payload.reply_markup = markup;
  return tg(env, 'sendMessage', payload);
}

function tellOwner(env, text, markup) {
  return tellChat(env, env.OWNER_ID, text, markup);
}

/** ضغطة «🖨️ اطبع»: صاحب البوت أو اللي وصلته الرسالة. */
async function printButton(env, body) {
  let u;
  try { u = JSON.parse(body); } catch (e) { return false; }
  const cb = u.callback_query;
  if (!cb || typeof cb.data !== 'string' || cb.data.indexOf('pcpr:') !== 0) return false;
  const rec = env.OFFICE_KV ? JSON.parse((await env.OFFICE_KV.get('pp:' + cb.data.slice(5))) || 'null') : null;
  const who = String(cb.from && cb.from.id);
  if (!rec || (who !== String(env.OWNER_ID) && rec.chats.indexOf(who) < 0)) {
    await tg(env, 'answerCallbackQuery', { callback_query_id: cb.id, text: 'الزر انتهى أو مو إلك' });
    return true;
  }
  await enqueue(env, { cmd: 'printpath', path: rec.path, chat: who });
  await tg(env, 'answerCallbackQuery', { callback_query_id: cb.id, text: '🖨️ انرسل للطابعة' });
  return true;
}

/** ✅ أو ❌ على أمر حساس. صاحب البوت بس. */
async function approvalButton(env, body) {
  let u;
  try { u = JSON.parse(body); } catch (e) { return false; }
  const cb = u.callback_query;
  if (!cb || typeof cb.data !== 'string' || !/^pc(ok|no):p[a-z0-9]+$/.test(cb.data)) return false;
  const ok = cb.data.indexOf('pcok:') === 0;
  const id = cb.data.slice(5);
  if (String(cb.from && cb.from.id) !== String(env.OWNER_ID)) {
    await tg(env, 'answerCallbackQuery', { callback_query_id: cb.id, text: 'الموافقة لصاحب البوت بس' });
    return true;
  }
  const raw = env.OFFICE_KV ? await env.OFFICE_KV.get('ap:' + id) : null;
  const msg = cb.message || {};
  if (!raw) {
    await tg(env, 'answerCallbackQuery', { callback_query_id: cb.id, text: 'الطلب انتهى أو انعالج' });
    return true;
  }
  // نشيل المعلّق حتى ما يتنفذ مرتين
  await env.OFFICE_KV.put('ap:' + id, '', { expirationTtl: 60 });
  if (ok) {
    const q = JSON.parse((await env.OFFICE_KV.get('queue')) || '[]');
    q.push(JSON.parse(raw));
    await env.OFFICE_KV.put('queue', JSON.stringify(q.slice(-20)));
  } else {
    await env.OFFICE_KV.put('pr:' + id, JSON.stringify({ id, ok: false, error: 'صاحب البوت رفض الأمر' }), { expirationTtl: DAY });
  }
  await tg(env, 'answerCallbackQuery', { callback_query_id: cb.id, text: ok ? '✅ انرسل للابتوب' : '❌ انرفض' });
  if (msg.chat && msg.message_id) {
    await tg(env, 'editMessageText', { chat_id: msg.chat.id, message_id: msg.message_id,
      text: String(msg.text || '').slice(0, 3500) + (ok ? '\n\n✅ وافقت' : '\n\n❌ رفضت') });
  }
  return true;
}

/** أمر من البوت للابتوب. الملف (b64) ينحفظ بـ KV والابتوب يسحبه بـ /office/file. */
async function officePush(request, env) {
  if (request.method !== 'POST' || !botOk(request, env)) return new Response('forbidden', { status: 403 });
  if (!env.OFFICE_KV) return json({ ok: false, error: 'OFFICE_KV not bound' }, 503);
  let data;
  try { data = await request.json(); } catch (e) { return json({ ok: false, error: 'bad json' }, 400); }
  if (!data || PUSH_CMDS.indexOf(data.cmd) < 0) return json({ ok: false, error: 'unknown command' }, 400);
  const cmd = { cmd: data.cmd, text: String(data.text || '').slice(0, 300), chat: String(data.chat || '') };
  if (FILE_CMDS.indexOf(data.cmd) >= 0) {
    if (typeof data.b64 !== 'string' || !data.b64) return json({ ok: false, error: 'no file' }, 400);
    const bin = atob(data.b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    cmd.file = 'f' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    cmd.name = String(data.name || 'ملف').slice(0, 120);
    await env.OFFICE_KV.put(cmd.file, bytes, { expirationTtl: FILE_TTL });
  }
  await enqueue(env, cmd);
  await addFeed(env, 'cmd', '🤖 ' + (OFFICE_CMDS[cmd.cmd] || cmd.cmd) + (cmd.name ? ': ' + cmd.name : ''));
  const seen = Number((await env.OFFICE_KV.get('seen')) || 0);
  return json({ ok: true, seen, now: Date.now() });
}

async function officeFile(request, env, url, ctx) {
  if (!pinOk(request, env)) return new Response('forbidden', { status: 403 });
  const key = url.searchParams.get('id') || '';
  if (!/^f[a-z0-9]+$/.test(key) || !env.OFFICE_KV) return new Response('bad id', { status: 400 });
  // ملف كبير مقطّع: نرجّع القطع ورا بعض بنفس الرد بدون ما نحمّله كله بالذاكرة
  const meta = await env.OFFICE_KV.get('m:' + key, { type: 'json' });
  if (meta) {
    const stream = typeof FixedLengthStream === 'function' ? new FixedLengthStream(meta.size) : new TransformStream();
    const pump = (async () => {
      const w = stream.writable.getWriter();
      try {
        for (let i = 0; i < meta.parts; i++) {
          const b = await env.OFFICE_KV.get(key + '.' + i, { type: 'arrayBuffer' });
          if (!b) throw new Error('part ' + i + ' gone');
          await w.write(new Uint8Array(b));
        }
        await w.close();
      } catch (e) { await w.abort(e); }
    })();
    if (ctx) ctx.waitUntil(pump);
    return new Response(stream.readable, { headers: { 'Content-Type': 'application/octet-stream' } });
  }
  const bytes = await env.OFFICE_KV.get(key, { type: 'arrayBuffer' });
  if (!bytes) return new Response('gone', { status: 404 });
  // ما نمسحه هنا: إذا انقطع التنزيل اللابتوب يعيد. ينمسح وحده بعد FILE_TTL
  return new Response(bytes, { headers: { 'Content-Type': 'application/octet-stream' } });
}

const json = (obj, status) => new Response(JSON.stringify(obj), { status: status || 200, headers: { 'Content-Type': 'application/json; charset=utf-8' } });

async function officePoll(request, env, url) {
  if (!pinOk(request, env)) return new Response('forbidden', { status: 403 });
  if (!env.OFFICE_KV) return new Response('OFFICE_KV not bound', { status: 503 });
  // الكتابة بـ KV محدودة (1000 باليوم ببلاش)، فنكتب بس إذا اكو أوامر أو نبضة (كل 3 دقايق)
  const raw = await env.OFFICE_KV.get('queue');
  const cmds = JSON.parse(raw || '[]');
  if (cmds.length) await env.OFFICE_KV.put('queue', '[]');
  if (url.searchParams.get('beat') === '1') {
    await env.OFFICE_KV.put('seen', String(Date.now()));
    // كان منقطع ورجع: نبلّغ مرة وحدة (كتابة KV بس وقت التغيير)
    const off = await env.OFFICE_KV.get('offline');
    if (off) {
      await env.OFFICE_KV.delete('offline');
      const mins = Math.round((Date.now() - Number(off)) / 60000);
      await tellOwner(env, '🟢 اللابتوب رجع متصل بعد انقطاع ' + mins + ' دقيقة.');
    }
  }
  return json({ cmds });
}

async function officeDone(request, env) {
  if (request.method !== 'POST' || !pinOk(request, env)) return new Response('forbidden', { status: 403 });
  let data;
  try { data = await request.json(); } catch (e) { return new Response('bad json', { status: 400 }); }
  const text = String((data && data.text) || '').slice(0, 500);
  if (!text) return new Response('empty', { status: 400 });
  // الأمر اللي جا من البوت ترجع نتيجته لنفس الشخص، ونسخة لصاحب البوت
  const chat = String((data && data.chat) || '');
  const toChat = /^-?\d+$/.test(chat) && chat !== String(env.OWNER_ID);
  let markup = null;
  if (data && typeof data.print === 'string' && data.print && env.OFFICE_KV) {
    const tk = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const chats = [String(env.OWNER_ID)].concat(toChat ? [chat] : []);
    await env.OFFICE_KV.put('pp:' + tk, JSON.stringify({ path: data.print.slice(0, 500), chats }), { expirationTtl: 14 * DAY });
    markup = { inline_keyboard: [[{ text: '🖨️ اطبع الحزمة', callback_data: 'pcpr:' + tk }]] };
  }
  if (env.OFFICE_KV) await addFeed(env, 'done', text);
  if (toChat) await tellChat(env, chat, '💻 ' + text, markup);
  const ok = await tellOwner(env, '💻 اللابتوب\n' + text, markup);
  return new Response(ok ? 'ok' : 'telegram error', { status: ok ? 200 : 502 });
}

async function officeStatus(request, env) {
  if (!pinOk(request, env) && !botOk(request, env)) return new Response('forbidden', { status: 403 });
  const seen = env.OFFICE_KV ? Number((await env.OFFICE_KV.get('seen')) || 0) : 0;
  return json({ seen, now: Date.now(), kv: !!env.OFFICE_KV });
}

// ---------------------------------------------------------------- الموقع

/** صاحب الرمز: 'owner' (OFFICE_PIN، حارث) أو 'manager' (MANAGER_PIN، بدون مصنع المناقصات) أو null. */
function pinRole(env, pin) {
  if (typeof pin !== 'string' || !pin) return null;
  if (env.OFFICE_PIN && pin === env.OFFICE_PIN) return 'owner';
  if (env.MANAGER_PIN && pin === env.MANAGER_PIN) return 'manager';
  return null;
}

/** اللابتوب (أوامر وطباعة ومصنع) لحارث بس: رمز المدير ينرفض. */
function laptopDenied(env, pin) {
  return pinRole(env, pin) === 'owner' ? null : json({ ok: false, error: 'owner only' }, 403);
}

/** يتأكد من رمز المكتب. 10 محاولات غلط من نفس الـ IP خلال ربع ساعة تقفل الدخول. يرجّع null إذا تمام. */
async function pinGate(request, env, pin) {
  if (!env.OFFICE_PIN) return new Response('office not configured', { status: 503 });
  const ip = request.headers.get('CF-Connecting-IP') || 'x';
  const kv = env.OFFICE_KV;
  const bad = kv ? Number((await kv.get('bad:' + ip)) || 0) : 0;
  if (bad >= BAD_PIN_LIMIT) return new Response('locked', { status: 429 });
  if (pinRole(env, pin)) return null;
  if (kv) await kv.put('bad:' + ip, String(bad + 1), { expirationTtl: 900 });
  if (bad + 1 === BAD_PIN_LIMIT) await tellOwner(env, '⚠️ أحد كتب رمز المكتب غلط ' + BAD_PIN_LIMIT + ' مرات (IP ' + ip + '). انقفل الدخول ربع ساعة.');
  return new Response('forbidden', { status: 403 });
}

/** سجل الموقع: آخر الأوامر (cmd) ونتايج اللابتوب (done). */
async function addFeed(env, kind, text) {
  const feed = JSON.parse((await env.OFFICE_KV.get('feed')) || '[]');
  feed.unshift({ k: kind, t: Date.now(), x: String(text).slice(0, 600) });
  await env.OFFICE_KV.put('feed', JSON.stringify(feed.slice(0, FEED_MAX)));
}

async function officeApi(request, env) {
  const gate = await pinGate(request, env, request.headers.get('X-Office-Pin'));
  if (gate) return gate;
  const kv = env.OFFICE_KV;
  const role = pinRole(env, request.headers.get('X-Office-Pin'));
  // المدير يشوف المناقصات بس: ما نرجّعله حالة اللابتوب ولا سجله
  if (role === 'manager') return json({ ok: true, now: Date.now(), kv: !!kv, data: !!(env.API_KEY && env.GAS_URL), role, seen: 0, queued: 0, feed: [] });
  const [seen, queue, feed] = kv
    ? await Promise.all([kv.get('seen'), kv.get('queue'), kv.get('feed')])
    : [0, '[]', '[]'];
  return json({ ok: true, now: Date.now(), kv: !!kv, data: !!(env.API_KEY && env.GAS_URL), role: pinRole(env, request.headers.get('X-Office-Pin')),
    seen: Number(seen || 0), queued: JSON.parse(queue || '[]').length, feed: JSON.parse(feed || '[]') });
}

/** ملف من الموقع: printfile (أي ملف للطباعة) أو tender (طلب مناقصة xlsx). */
async function officeUpload(request, env) {
  if (request.method !== 'POST') return new Response('method', { status: 405 });
  const gate = await pinGate(request, env, request.headers.get('X-Office-Pin'));
  if (gate) return gate;
  const denied = laptopDenied(env, request.headers.get('X-Office-Pin'));
  if (denied) return denied;
  if (!env.OFFICE_KV) return json({ ok: false, error: 'OFFICE_KV not bound' }, 503);
  let data;
  try { data = await request.json(); } catch (e) { return json({ ok: false, error: 'bad json' }, 400); }
  if (!data || FILE_CMDS.indexOf(data.cmd) < 0) return json({ ok: false, error: 'unknown command' }, 400);
  const name = String(data.name || 'ملف').replace(/[\\/:*?"<>|]/g, '_').slice(0, 120);
  if (data.cmd === 'tender' && !/\.(xlsx|json)$/i.test(name)) return json({ ok: false, error: 'xlsx only' }, 400);
  if (typeof data.b64 !== 'string' || !data.b64) return json({ ok: false, error: 'no file' }, 400);
  let bytes;
  try {
    const bin = atob(data.b64);
    bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  } catch (e) { return json({ ok: false, error: 'bad file' }, 400); }
  if (bytes.length > UPLOAD_MAX) return json({ ok: false, error: 'too big' }, 413);
  const cmd = { cmd: data.cmd, text: '', chat: '', name };
  cmd.file = 'f' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  await env.OFFICE_KV.put(cmd.file, bytes, { expirationTtl: FILE_TTL });
  await enqueue(env, cmd);
  await addFeed(env, 'cmd', '🌐 ' + OFFICE_CMDS[data.cmd] + ': ' + name);
  await tellOwner(env, '🖥️ الموقع\n' + OFFICE_CMDS[data.cmd] + ': ' + name);
  const seen = Number((await env.OFFICE_KV.get('seen')) || 0);
  return json({ ok: true, seen, now: Date.now() });
}

/** قطعة من ملف كبير. المعرّف يسويه الموقع (f + حروف صغيرة وأرقام). */
async function officePart(request, env, url) {
  if (request.method !== 'POST') return new Response('method', { status: 405 });
  const gate = await pinGate(request, env, request.headers.get('X-Office-Pin'));
  if (gate) return gate;
  const denied = laptopDenied(env, request.headers.get('X-Office-Pin'));
  if (denied) return denied;
  if (!env.OFFICE_KV) return json({ ok: false, error: 'OFFICE_KV not bound' }, 503);
  const id = url.searchParams.get('id') || '';
  const n = Number(url.searchParams.get('n'));
  if (!/^f[a-z0-9]{8,24}$/.test(id) || !Number.isInteger(n) || n < 0 || n >= PART_COUNT) return json({ ok: false, error: 'bad part' }, 400);
  const bytes = await request.arrayBuffer();
  if (!bytes.byteLength || bytes.byteLength > PART_MAX) return json({ ok: false, error: 'bad size' }, 413);
  await env.OFFICE_KV.put(id + '.' + n, bytes, { expirationTtl: FILE_TTL });
  return json({ ok: true });
}

/** كل القطع وصلت: نتأكد منها ونحط الملف بطابور اللابتوب. */
async function officeCommit(request, env) {
  if (request.method !== 'POST') return new Response('method', { status: 405 });
  const gate = await pinGate(request, env, request.headers.get('X-Office-Pin'));
  if (gate) return gate;
  const denied = laptopDenied(env, request.headers.get('X-Office-Pin'));
  if (denied) return denied;
  if (!env.OFFICE_KV) return json({ ok: false, error: 'OFFICE_KV not bound' }, 503);
  let data;
  try { data = await request.json(); } catch (e) { return json({ ok: false, error: 'bad json' }, 400); }
  if (!data || FILE_CMDS.indexOf(data.cmd) < 0) return json({ ok: false, error: 'unknown command' }, 400);
  const id = String(data.id || ''), parts = Number(data.parts), size = Number(data.size);
  if (!/^f[a-z0-9]{8,24}$/.test(id) || !Number.isInteger(parts) || parts < 1 || parts > PART_COUNT) return json({ ok: false, error: 'bad id' }, 400);
  if (!(size > 0) || size > BIG_MAX) return json({ ok: false, error: 'too big' }, 413);
  const name = String(data.name || 'ملف').replace(/[\\/:*?"<>|]/g, '_').slice(0, 120);
  if (data.cmd === 'tender' && !/\.(xlsx|json)$/i.test(name)) return json({ ok: false, error: 'xlsx only' }, 400);
  // نتأكد كل القطع موجودة (list ما يقرأ المحتوى)
  const listed = await env.OFFICE_KV.list({ prefix: id + '.' });
  const have = new Set(listed.keys.map(k => k.name));
  for (let i = 0; i < parts; i++) if (!have.has(id + '.' + i)) return json({ ok: false, error: 'missing part ' + i }, 409);
  await env.OFFICE_KV.put('m:' + id, JSON.stringify({ parts, size }), { expirationTtl: FILE_TTL });
  const cmd = { cmd: data.cmd, text: '', chat: '', name, file: id };
  await enqueue(env, cmd);
  const mb = (size / 1048576).toFixed(1);
  await addFeed(env, 'cmd', '🌐 ' + OFFICE_CMDS[data.cmd] + ': ' + name + ' (' + mb + ' ميغا)');
  await tellOwner(env, '🖥️ الموقع\n' + OFFICE_CMDS[data.cmd] + ': ' + name + ' (' + mb + ' ميغا)');
  const seen = Number((await env.OFFICE_KV.get('seen')) || 0);
  return json({ ok: true, seen, now: Date.now() });
}

// ---------------------------------------------------------------- منصة المناقصات (itp.iq)

const ITP_API = 'https://api.itp.iq/api/bus/tenders/get';
const ITP_EVERY = 30 * 60 * 1000;
const ITP_GOVS = ['كركوك', 'نينوى', 'صلاح الدين', 'الأنبار', 'بغداد'];
// المنصة ما بيها حقل محافظة: نعرفها من العنوان، بعدين مكان شراء الوثائق، بعدين اسم الجهة وجهاتها الأعلى.
// '-' = محافظة ثانية (ننطيها). اللي ما ينعرف (وزارات ودوائر مركزية) = «مركزي».
const GOV_WORDS = {
  'كركوك': ['كركوك', 'الحويجة', 'داقوق', 'الدبس', 'دبس', 'التون كوبري', 'آلتون كوبري', 'الزاب', 'تازة', 'نفط الشمال', 'غاز الشمال'],
  'نينوى': ['نينوى', 'نينوي', 'الموصل', 'موصل', 'تلعفر', 'سنجار', 'الحمدانية', 'بعشيقة', 'القيارة', 'ربيعة', 'البعاج', 'الحضر', 'مخمور', 'تلكيف', 'ام الربيعين'],
  'صلاح الدين': ['صلاح الدين', 'تكريت', 'سامراء', 'بيجي', 'بيجى', 'الشرقاط', 'الدجيل', 'بلد', 'طوزخورماتو', 'الطوز', 'الضلوعية', 'الاسحاقي', 'مصافي الشمال'],
  'الأنبار': ['الانبار', 'الرمادي', 'الفلوجة', 'هيت', 'حديثة', 'القائم', 'عانة', 'راوة', 'الرطبة', 'الخالدية', 'الحبانية', 'الكرمة', 'العامرية'],
  'بغداد': ['بغداد', 'الكرخ', 'الرصافة', 'الدورة', 'الكاظمية', 'الاعظمية', 'ابو غريب', 'المحمودية', 'الطارمية', 'المدائن', 'التاجي', 'اليوسفية', 'الزعفرانية', 'مدينة الصدر', 'المنصور', 'الحسينية', 'مصافي الوسط'],
  '-': ['البصرة', 'بصرة', 'الزبير', 'الفاو', 'ام قصر', 'ذي قار', 'الناصرية', 'ميسان', 'العمارة', 'واسط', 'الكوت', 'النعمانية', 'الديوانية', 'القادسية',
    'النجف', 'كربلاء', 'بابل', 'الحلة', 'المسيب', 'المثنى', 'السماوة', 'ديالى', 'بعقوبة', 'الخالص', 'المقدادية', 'اربيل', 'السليمانية', 'دهوك',
    'حلبجة', 'مصافي الجنوب', 'نفط الجنوب', 'نفط ميسان', 'نفط ذي قار', 'غاز الجنوب', 'نفط البصرة', 'الفرات الاوسط']
};
const normAr = s => String(s || '').replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/\s+/g, ' ');
const GOV_INDEX = Object.keys(GOV_WORDS).flatMap(g => GOV_WORDS[g].map(w => [normAr(w), g]));

function firstGov(text) {
  const t = normAr(text);
  let best = null, at = Infinity;
  for (const [w, g] of GOV_INDEX) { const i = t.indexOf(w); if (i >= 0 && i < at) { at = i; best = g; } }
  return best;
}

function govOf(x) {
  const chain = [];
  for (let o = x.organization; o; o = o.parentOrganization) chain.push(o.name);
  for (const f of [x.title, x.documentPurchasePlace, chain.join(' / ')]) { const g = firstGov(f); if (g) return g; }
  return 'مركزي';
}

// تاريخ ووقت بغداد (UTC+3 طول السنة)
function bgd(iso, withTime) {
  if (!iso) return '';
  const d = new Date(Date.parse(iso) + 3 * 3600 * 1000).toISOString();
  return withTime ? d.slice(0, 10) + ' ' + d.slice(11, 16) : d.slice(0, 10);
}

function slimItp(x, gov) {
  const chain = [];
  for (let o = x.organization; o; o = o.parentOrganization) chain.push(o.name);
  const ad = (x.tenderFiles || []).find(f => f.type === 'AdDocument') || (x.tenderFiles || [])[0];
  return {
    id: x.tenderId, title: String(x.title || '').trim(), type: x.type || '', subject: x.subject || '', number: String(x.number || '').trim(),
    entity: chain[0] || '', ministry: chain.length > 1 ? chain[chain.length - 1] : '', place: String(x.documentPurchasePlace || '').trim().slice(0, 200),
    cost: x.estimatedCost || '', cur: x.currencyCode || 'IQD', doc: x.documentPrice || '',
    publish: bgd(x.publishDate), close: bgd(x.closeDate, true), gov,
    tags: (x.tags || []).map(t => t.name).slice(0, 5), pdf: ad ? ad.url : '', ext: x.extensionCount || 0, rep: x.republishCount || 0
  };
}

/** يسحب كل المناقصات المفتوحة (الغلق من اليوم وجاي) ويخزن مناقصات المحافظات الخمس والمركزية بـ KV. */
async function syncItp(env, force) {
  const kv = env.OFFICE_KV;
  if (!kv) return null;
  const last = Number((await kv.get('itp:at')) || 0);
  if (Date.now() - last < (force ? 2 * 60 * 1000 : ITP_EVERY)) return null; // التحديث اليدوي مرة كل دقيقتين بالكثير
  await kv.put('itp:at', String(Date.now())); // حتى ما يشتغل مرتين بنفس الوقت
  const from = new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10) + 'T00:00:00Z';
  const all = [];
  for (let page = 0; page < 10; page++) {
    const res = await fetch(ITP_API, {
      method: 'POST',
      // المنصة ترفض الطلب بدون متصفح معروف
      headers: { 'Content-Type': 'application/json', 'Accept': 'application/json', 'Origin': 'https://itp.iq', 'Referer': 'https://itp.iq/',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36' },
      body: JSON.stringify({ page, count: 100, closeDateFrom: from })
    });
    if (!res.ok) throw new Error('itp ' + res.status);
    const d = await res.json();
    const rows = d.data || [];
    all.push(...rows);
    if (rows.length < 100) break;
  }
  const items = [];
  for (const x of all) {
    if (x.status !== 'Published') continue;
    const gov = govOf(x);
    if (gov !== '-') items.push(slimItp(x, gov));
  }
  items.sort((a, b) => a.close < b.close ? -1 : a.close > b.close ? 1 : 0);
  const data = { at: Date.now(), open: all.filter(x => x.status === 'Published').length, items };
  await kv.put('itp', JSON.stringify(data));
  await alertNewItp(env, items);
  return data;
}

/** رسالة وحدة بالمناقصات الجديدة بالمحافظات الخمس (أول مرة بس يحفظ الموجود). */
async function alertNewItp(env, items) {
  const kv = env.OFFICE_KV;
  const mine = items.filter(t => ITP_GOVS.indexOf(t.gov) >= 0);
  const prevRaw = await kv.get('itp:seen');
  const prev = new Set(JSON.parse(prevRaw || '[]'));
  const fresh = mine.filter(t => !prev.has(t.id));
  if (!fresh.length && prevRaw) return;
  await kv.put('itp:seen', JSON.stringify(Array.from(new Set(mine.map(t => t.id).concat(Array.from(prev)))).slice(0, 600)));
  if (!prevRaw || env.ITP_ALERTS === '0' || !env.TG_TOKEN || !env.OWNER_ID) return;
  const order = t => (t.gov === 'كركوك' ? 0 : 1);
  fresh.sort((a, b) => order(a) - order(b));
  const lines = fresh.slice(0, 15).map(t => '• ' + t.gov + ' | ' + t.title.slice(0, 90) + '\n  ' + t.entity.slice(0, 70) +
    (t.cost ? ' | ' + Number(t.cost).toLocaleString('en-US') : '') + ' | غلق ' + t.close.slice(0, 10) + '\n  https://itp.iq/BUSINESS/tenders/' + t.id);
  await tellOwner(env, '📢 مناقصات جديدة بالمنصة (' + fresh.length + '):\n\n' + lines.join('\n') +
    (fresh.length > 15 ? '\n\n…والباقي بالموقع' : ''));
}

async function itpData(env, fresh) {
  if (!env.OFFICE_KV) return json({ ok: false, error: 'OFFICE_KV not bound' }, 503);
  let data = null;
  try { data = await syncItp(env, fresh); } catch (e) { console.log('itp', e); }
  if (!data) data = JSON.parse((await env.OFFICE_KV.get('itp')) || 'null');
  if (!data) return json({ ok: false, error: 'itp not synced yet' }, 503);
  return json(Object.assign({ ok: true }, data));
}

const DATA_TTL = 120; // ثانيتين دقيقة: Apps Script بطيء، فنخزن النتيجة شوية

/** قراءة بس من جدول البوت. ما نرجّع معرّفات تلغرام ولا مجلدات الدرايف. */
async function officeData(request, env, url) {
  const gate = await pinGate(request, env, request.headers.get('X-Office-Pin'));
  if (gate) return gate;
  const what = url.searchParams.get('what');
  if (what === 'itp') return itpData(env, url.searchParams.get('fresh') === '1');
  if (what !== 'tenders' && what !== 'requests') return json({ ok: false, error: 'bad what' }, 400);
  if (what === 'requests' && pinRole(env, request.headers.get('X-Office-Pin')) !== 'owner') return json({ ok: false, error: 'owner only' }, 403);
  if (!env.API_KEY || !env.GAS_URL) return json({ ok: false, error: 'API_KEY not set' }, 503);
  const cacheKey = new Request('https://office.cache/' + what);
  const cache = caches.default;
  if (url.searchParams.get('fresh') !== '1') {
    const hit = await cache.match(cacheKey);
    if (hit) return hit;
  }
  const payload = what === 'tenders' ? { action: 'tenders_list' } : { action: 'list', status: '' };
  payload.api_key = env.API_KEY;
  let body;
  try {
    // Apps Script يرد بتحويل 302 لصفحة النتيجة؛ fetch يتبعه ويحوّله GET
    const res = await fetch(env.GAS_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    body = JSON.parse(await res.text());
  } catch (e) {
    return json({ ok: false, error: 'apps script unreachable' }, 502);
  }
  if (!body || !body.ok) return json({ ok: false, error: String((body && body.error) || 'apps script error') }, 502);
  let items;
  if (what === 'tenders') {
    items = (body.tenders || []).map(t => ({ key: t.key, title: t.title, entity: t.entity, number: t.number, gov: t.gov,
      category: t.category, cost: t.cost, closing: t.closing, link: t.link, fit: t.fit, notes: t.notes, status: t.status, added: t.added }));
  } else {
    items = (body.requests || []).slice(-60).reverse().map(r => ({ id: r.id, created: r.created, type: r.type, requester: r.requester,
      company: r.company, number: r.number, entity: r.entity, notes: String(r.notes || '').slice(0, 400), status: r.status, updated: r.updated }));
  }
  const out = json({ ok: true, at: Date.now(), items });
  out.headers.set('Cache-Control', 'max-age=' + DATA_TTL);
  await cache.put(cacheKey, out.clone());
  return out;
}

// ---------------------------------------------------------------- إيد Claude

function pcOk(request, env) {
  return !!env.PC_KEY && request.headers.get('X-PC-Key') === env.PC_KEY;
}

async function pcRoute(request, env, url) {
  if (!env.OFFICE_KV) return json({ ok: false, error: 'OFFICE_KV not bound' }, 503);
  const id = url.searchParams.get('id') || '';
  const path = url.pathname;
  if (path === '/pc/cmd' && request.method === 'POST') {
    if (!pcOk(request, env)) return new Response('forbidden', { status: 403 });
    let data;
    try { data = await request.json(); } catch (e) { return json({ ok: false, error: 'bad json' }, 400); }
    if (!data || (PC_OPS.indexOf(data.op) < 0 && !APPROVE_OPS[data.op])) return json({ ok: false, error: 'unknown op' }, 400);
    const cmd = { cmd: 'pc', op: data.op };
    const args = data.args || {};
    const raw = JSON.stringify(args);
    cmd.id = 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    if (APPROVE_OPS[data.op]) {
      if (raw.length > 2000) return json({ ok: false, error: 'args too long' }, 400);
      cmd.args = args;
      await env.OFFICE_KV.put('ap:' + cmd.id, JSON.stringify(cmd), { expirationTtl: APPROVAL_TTL });
      const lines = Object.keys(args).map(k => '• ' + k + ': ' + String(args[k]).slice(0, 300));
      await tellOwner(env, '🟡 Claude يطلب أمر على اللابتوب:\n' + APPROVE_OPS[data.op] + ' (' + data.op + ')' +
        (lines.length ? '\n' + lines.join('\n') : '') + '\n\nما يتنفذ إلا توافق (خلال ساعة).',
        { inline_keyboard: [[{ text: '✅ نفّذ', callback_data: 'pcok:' + cmd.id }, { text: '❌ ارفض', callback_data: 'pcno:' + cmd.id }]] });
      return json({ ok: true, id: cmd.id, awaiting_approval: true, now: Date.now(),
        seen: Number((await env.OFFICE_KV.get('seen')) || 0) });
    }
    // الملفات الكبيرة ما تنحط بالطابور: تنحفظ لحالها واللابتوب يسحبها
    if (raw.length > 20000) {
      await env.OFFICE_KV.put('pa:' + cmd.id, raw, { expirationTtl: DAY });
      cmd.argsRef = true;
    } else {
      cmd.args = args;
    }
    const q = JSON.parse((await env.OFFICE_KV.get('queue')) || '[]');
    q.push(cmd);
    await env.OFFICE_KV.put('queue', JSON.stringify(q.slice(-20)));
    const seen = Number((await env.OFFICE_KV.get('seen')) || 0);
    return json({ ok: true, id: cmd.id, seen, now: Date.now() });
  }
  if (path === '/pc/result' && request.method === 'GET') {
    if (!pcOk(request, env)) return new Response('forbidden', { status: 403 });
    const r = await env.OFFICE_KV.get('pr:' + id);
    if (!r) return json({ ok: true, pending: true });
    return new Response(r, { headers: { 'Content-Type': 'application/json; charset=utf-8' } });
  }
  if (path === '/pc/result' && request.method === 'POST') {
    if (!pinOk(request, env)) return new Response('forbidden', { status: 403 });
    const body = await request.text();
    let data;
    try { data = JSON.parse(body); } catch (e) { return json({ ok: false, error: 'bad json' }, 400); }
    if (!/^p[a-z0-9]+$/.test(String(data.id || ''))) return json({ ok: false, error: 'bad id' }, 400);
    await env.OFFICE_KV.put('pr:' + data.id, body, { expirationTtl: DAY });
    return json({ ok: true });
  }
  if (path === '/pc/args') {
    if (!pinOk(request, env)) return new Response('forbidden', { status: 403 });
    const r = await env.OFFICE_KV.get('pa:' + id);
    if (!r) return new Response('gone', { status: 404 });
    return new Response(r, { headers: { 'Content-Type': 'application/json; charset=utf-8' } });
  }
  return new Response('not found', { status: 404 });
}
