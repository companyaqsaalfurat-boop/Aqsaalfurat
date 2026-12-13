import {liveWorkerFetch,runBatchCron,bindManagerDecision,queueOwnerDeviceJob,queueLaptopCommand,laptopJobView,decideLaptopApproval,laptopLiveError,outgoingForOwner,notifyEvent,notifyEnabled,addNotifySink,registerPackage,printReadyPackage} from './aqsa-integration/worker.mjs';
import {botInWorker,handleBotUpdate,botApiRoute,botCron,botManagerId,botRecentRequests} from './aqsa-bot/index.mjs';
import {recordCronTick,healthAlerts} from './aqsa-integration/health.mjs';
import {isAdmin,isFullOperator,directorFull} from './aqsa-integration/policy.mjs';
import {rateTender,ratingConfig} from './itp-rating/rate.mjs';
import {RATING_FACTS} from './itp-rating/facts.mjs';
import {filesR2Enabled,createR2FilesStore} from './aqsa-integration/files-store.mjs';
import {createTenderRegister} from './aqsa-executor/tender-register.mjs';
const LIVE_ASSETS = '/*LIVE_ASSETS*/';
// صفحات يفتحها الناس بالمتصفح (مو API): هذني بس تتحول للدومين الرسمي
const PAGE_PATHS = new Set(['/', '/app', '/app/', '/admin', '/admin/', '/hq', '/hq/', '/office', '/office/', '/nexus', '/nexus/', '/suhail', '/suhail/', '/aqsa-live', '/aqsa-live/', '/aqsa-live/login.html', '/suhail-app', '/suhail-app/', '/suhail-app/login.html']);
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
 *   (ITP_ALERTS = 0 بالمتغيرات يطفيها). ونفس التنبيه يوصل للمدير عبر notify مال Apps Script (ITP_ALERTS_MANAGER = 0 يطفيه).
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
 * «إيد Claude» (bot/bridge.py pc ...) — هيدر X-PC-Key = PC_KEY (متغير Secret بالوسيط وبيئة الجلسة)، أو CODEX_KEY لـ Codex:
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
 * AQSA NEXUS (مركز القيادة، بنفس رمز المكتب):
 *   GET  /nexus          الصفحة (من nexus.html)
 *   POST /office/pc      {op, args} أمر من مكتبة اللابتوب (حارث بس؛ الحساسة توصل موافقة بتلغرام مثل Claude)
 *   GET  /office/pc?id=  نتيجته
 *   GET/POST /office/ai  طابور المهام لـ Claude وChatGPT (بدون API): الموقع يسوي المهمة، Claude يسحبها
 *                        بـ bridge.py ai، وChatGPT بنسخ ولصق. الأوامر بالجواب (```aqsa) ما تتنفذ إلا حارث يضغط.
 *   GET/POST /pc/ai      نفس الطابور لـ Claude وCodex (X-PC-Key)
 *   CODEX_KEY (اختياري، Secret): مفتاح ثاني لـ Codex، نفس صلاحيات PC_KEY؛ رسائل الموافقة تبين «Codex يطلب»
 *
 * لا تلصق هذا الملف بـ Cloudflare مباشرة: الصق bot/single/worker.js
 * (يتولّد بـ python3 bot/cloudflare/build.py ويكون بيه المكتب).
 */
const OFFICE_HTML = '/*OFFICE_HTML*/';
const NEXUS_HTML = '/*NEXUS_HTML*/';
const HQ_HTML = '/*HQ_HTML*/';
const OFFICE3D_JS = '/*OFFICE3D_JS*/';
// صفحة الشركة العامة على الرابط الرئيسي (حارث، 2026-12-13): معلومات بس، مفصولة تماماً عن التطبيق (ماكو روابط ولا سكربت).
const COMPANY_HTML = '/*COMPANY_HTML*/';

const APP_ICON = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" rx="112" fill="#0c1b28"/>' +
  '<path d="M128 344 256 120l128 224M168 280h176" fill="none" stroke="#76ebd4" stroke-width="36" stroke-linecap="round" stroke-linejoin="round"/>' +
  '<circle cx="256" cy="392" r="22" fill="#f0bf76"/></svg>';
const APP_MANIFEST = {
  name: 'أقصى الفرات', short_name: 'أقصى الفرات', lang: 'ar', dir: 'rtl', start_url: '/app/', scope: '/', display: 'standalone',
  background_color: '#07111a', theme_color: '#08121c',
  icons: [{ src: '/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any maskable' }]
};
const FEED_MAX = 40;
const NEW_MAX = 200;    // آخر المناقصات الجديدة (للجرس وشارة «جديد» بالتطبيق)
const UPLOAD_MAX = 15 * 1024 * 1024; // رفع base64 بطلب واحد (نفس حد البوت)
const BIG_MAX = 150 * 1024 * 1024;    // الملف المقطّع من الموقع
const PART_MAX = 20 * 1024 * 1024;    // حد الخادم للقطعة: أقل من سقف KV
const BROWSER_PART = 16 * 1024 * 1024; // الموقع يرفع بهذا القياس (أقل من PART_MAX)
const PART_COUNT = Math.ceil(BIG_MAX / BROWSER_PART); // 150MB = 10 أجزاء، مو 8
const BAD_PIN_LIMIT = 10;

const OFFICE_CMDS = {
  print: '🖨️ اطبع صفحة تجربة',
  printfile: '🖨️ اطبع ملف',
  inboxfile: '📥 استلام ملف للمراجعة بدون طباعة',
  tender: '📦 مناقصة جديدة',
  shutdown: '⏻ طفّي اللابتوب',
  restart: '🔄 إعادة تشغيل اللابتوب',
  wake: '💡 شغّل اللابتوب',
  sleep: '🌙 نوّم اللابتوب',
  lock: '🔒 اقفل الشاشة',
  text: '✍️ أمر مكتوب',
  docs: '⏰ فحص المستمسكات',
  status: '💻 تقرير حالة اللابتوب',
  voice: '🎙️ صوت باللابتوب',
  volup: '🔊 علّي صوت اللابتوب',
  voldown: '🔉 نزّل صوت اللابتوب',
  volmute: '🔇 سكّت/شغّل صوت اللابتوب'
};

// أوامر يكدر البوت يدزها للابتوب
const PUSH_CMDS = ['print', 'shutdown', 'restart', 'sleep', 'lock', 'text', 'printfile', 'inboxfile', 'tender', 'docs', 'status', 'voice', 'volup', 'voldown', 'volmute'];
const FILE_CMDS = ['printfile', 'inboxfile', 'tender', 'voice'];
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
// لابتوب حارث (المصنع): محرك المناقصات وتعديل الكتب والبرامج. ما يطبع ولا يشغّل أمر حر.
const FACTORY_OPS = ['status', 'roots', 'ls', 'get', 'put', 'mkdir', 'office', 'tender_study', 'tender_condense', 'tender_build', 'part4',
  'tender_check', 'tender_official', 'install', 'sync_code'];
const FACTORY_APPROVE = {
  tender_official: 'بناء رسمي يحجز أرقام صادر من الشركات.json (بعد قرار المدير)',
  install: 'تنصيب برنامج على لابتوب حارث من القائمة المسموحة',
  sync_code: 'تحديث كود المصنع بلابتوب حارث (git pull)'
};
const FACTORY_FILE_OPS = ['put', 'tender_study', 'tender_condense', 'part4'];
const APPROVAL_TTL = 3600;
// الموافقات المعلّقة بمفتاح واحد (ap:list) حتى التطبيق يعرضها بدون KV list (حده 1000 باليوم ببلاش)
async function pendingApprovals(env) {
  const now = Date.now();
  return JSON.parse((await env.OFFICE_KV.get('ap:list')) || '[]').filter(a => now - a.at < APPROVAL_TTL * 1000);
}
async function dropApproval(env, id) {
  const list = await pendingApprovals(env);
  await env.OFFICE_KV.put('ap:list', JSON.stringify(list.filter(a => a.id !== id)));
}
const DAY = 24 * 3600;
const FILE_TTL = 3 * 24 * 3600; // ملف الطباعة ينمسح من KV وحده بعد 3 أيام إذا ما انسحب

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    // الدومين الرسمي (بعد موافقة حارث): CANONICAL_ORIGIN = https://aqsaalfurat.com يحوّل الصفحات العادية بس.
    // الـ API والبوت (POST) وطابور اللابتوب والملفات ما تتحول أبداً، حتى ما ينكسر شي يأشر على workers.dev.
    if (env.CANONICAL_ORIGIN && request.method === 'GET' && url.origin !== env.CANONICAL_ORIGIN && PAGE_PATHS.has(url.pathname)) {
      return Response.redirect(env.CANONICAL_ORIGIN + url.pathname + url.search, 301);
    }
    // الرابط الرئيسي / صار صفحة الشركة العامة (2026-12-13)، ما يتحول للتطبيق.
    // V3-8 «حوّل» (2026-11-15): AQSA_APP_V3_HOME=1 يخلي سُهيل القديمة (الصفحة الرئيسية ودخولها بس) تفتح التطبيق الجديد.
    // الشاشات الفرعية (/suhail-app/study.html وغيرها) تبقى شغالة لأن «أدواتي» يربطها. الرجوع: "0".
    if (request.method === 'GET' && env.AQSA_APP_V3_ENABLED === '1' && env.AQSA_APP_V3_HOME === '1' &&
        ['/suhail-app', '/suhail-app/', '/suhail-app/index.html', '/suhail-app/login.html', '/suhail', '/suhail/'].includes(url.pathname))
      return Response.redirect(new URL('/app/', request.url), 302);
    if(url.pathname==='/suhail'||url.pathname==='/suhail/') return Response.redirect(new URL('/suhail-app/',request.url),302);
    if(env.LEGACY_UI_REDIRECT==='1'&&request.method==='GET'&&['/office','/office/','/nexus','/nexus/','/hq','/hq/'].includes(url.pathname))
      return Response.redirect(new URL('/suhail-app/',request.url),302); // «سُهيل»: رابط قصير لنفس الواجهة
    if(url.pathname==='/app'||(url.pathname.startsWith('/app/')&&url.pathname!=='/app/office3d.js')||url.pathname.startsWith('/api/aqsa/v1/')||url.pathname==='/aqsa-live'||url.pathname.startsWith('/aqsa-live/')||url.pathname==='/suhail-app'||url.pathname.startsWith('/suhail-app/')) return liveWorkerFetch(request,env,LIVE_ASSETS,ctx,{notify:msg=>tellOwner(env,msg),appV3:{decide:d=>recordManagerDecision(env,d),read:()=>readDecisionsData(env),jobs:{get:()=>aiJobs(env),save:l=>aiSave(env,l)},notifyManager:(t,ev)=>notifyEvent(env,{kind:'study_ready',audience:'manager',key:ev&&ev.key,title:'الدراسة جاهزة',body:ev&&ev.title?ev.title:t,link:ev&&ev.tenderId?'#/tender/'+encodeURIComponent(ev.tenderId):'#/'},{telegram:()=>tellManagerViaBot(env,t)})},
      appNotify:{sendPrint:(rec,actor)=>sendPackagePrint(env,rec,actor),managerChat:async()=>botInWorker(env)?String(await botManagerId(env).catch(()=>'')||''):'',tellOwner:t=>tellOwner(env,t)}});
    // صفحة الشركة العامة (حارث، 2026-12-13): أي زائر يشوف معلومات الشركة بس. التطبيق على /app/ بدخول.
    if ((request.method === 'GET' || request.method === 'HEAD') && (url.pathname === '/' || url.pathname === '/index.html')) {
      return new Response(request.method === 'HEAD' ? null : COMPANY_HTML, {headers:{
        'Content-Type':'text/html; charset=utf-8', 'Cache-Control':'public, max-age=300',
        'X-Content-Type-Options':'nosniff', 'X-Frame-Options':'DENY', 'Referrer-Policy':'no-referrer',
        'Permissions-Policy':'camera=(), microphone=(), geolocation=()',
        'Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"
      }});
    }
    // Deliberately accessed owner-only route. Legacy /hq is retained for compatibility, not navigation.
    if (request.method === 'GET' && (url.pathname === '/admin' || url.pathname === '/admin/')) {
      const session = await liveWorkerFetch(new Request(new URL('/api/aqsa/v1/session', request.url), request), env, LIVE_ASSETS);
      if (!session.ok) return session;
      const identity = await session.json();
      if (!isAdmin(identity)) return json({error:'NOT_AUTHORIZED'}, 403);
      return new Response(HQ_HTML, {headers:{
        'Content-Type':'text/html; charset=utf-8', 'Cache-Control':'no-store, private',
        'X-Content-Type-Options':'nosniff', 'X-Frame-Options':'DENY', 'Referrer-Policy':'no-referrer',
        'Permissions-Policy':'camera=(), microphone=(), geolocation=()',
        'Content-Security-Policy':"default-src 'none'; script-src 'self' 'unsafe-inline' https://cdnjs.cloudflare.com https://cdn.jsdelivr.net; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data: blob:; connect-src 'self'; manifest-src 'self'; frame-src 'self' https://www.google.com https://drive.google.com; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
        // Session refresh must reach the browser, including the new expiry, even on an admin visit.
        ...(session.headers.has('set-cookie')?{'Set-Cookie':session.headers.get('set-cookie')}:{})
      }});
    }
    if (request.method === 'GET' && (url.pathname === '/hq' || url.pathname === '/hq/')) {
      return new Response(HQ_HTML, { headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store, private',
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'DENY',
        'Referrer-Policy': 'no-referrer',
        // سُهيل ينفتح داخل التطبيق بإطار من نفس الأصل، فالمايك مسموح لنفس الأصل بس
        'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
        'Content-Security-Policy': "default-src 'none'; script-src 'self' 'unsafe-inline' https://cdnjs.cloudflare.com https://cdn.jsdelivr.net; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data: blob:; connect-src 'self'; manifest-src 'self'; frame-src 'self' https://www.google.com https://drive.google.com; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"
      }});
    }
    // التطبيق ينضاف للشاشة الرئيسية بالموبايل مثل تطبيق
    if (request.method === 'GET' && url.pathname === '/manifest.webmanifest') {
      return new Response(JSON.stringify(APP_MANIFEST), { headers: { 'Content-Type': 'application/manifest+json; charset=utf-8', 'Cache-Control': 'max-age=3600' } });
    }
    // المكتب 3D لتطبيق أقصى ون: يتحمّل بس لمّا يفتحه المستخدم (bot/cloudflare/office3d.js)
    if (request.method === 'GET' && url.pathname === '/app/office3d.js') {
      return new Response(OFFICE3D_JS, { headers: { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' } });
    }
    if (request.method === 'GET' && url.pathname === '/icon.svg') {
      return new Response(APP_ICON, { headers: { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'max-age=86400' } });
    }
    if (request.method === 'GET' && url.pathname === '/healthz') {
      return json({ ok: true, service: 'aqsa-nexus', version: 'command-v2' });
    }
    if (url.pathname === '/office' || url.pathname === '/office/') {
      return new Response(OFFICE_HTML, {
        headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' }
      });
    }
    if (url.pathname === '/nexus' || url.pathname === '/nexus/') {
      return new Response(NEXUS_HTML, {
        headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache', 'X-Frame-Options': 'SAMEORIGIN' }
      });
    }
    if (url.pathname === '/mcp/claude-r0') return nexusMcp(request, env, url, {r0Only:true});
    if (url.pathname === '/mcp') return nexusMcp(request, env, url);
    if (url.pathname === '/office/cmd') return officeCommand(request, env);
    if (url.pathname === '/office/pc') return officePc(request, env, url);
    if (url.pathname === '/office/ai') return officeAi(request, env);
    if (url.pathname === '/office/decide') return officeDecide(request, env);
    if (url.pathname === '/office/read') return officeRead(request, env);
    if (url.pathname === '/office/api') return officeApi(request, env);
    if (url.pathname === '/office/upload') return officeUpload(request, env);
    if (url.pathname === '/office/part') return officePart(request, env, url);
    if (url.pathname === '/office/parts' && filesR2Enabled(env)) return officeParts(request, env, url);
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
    // بطاقة D: أوامر bridge.py بالوسيط (تشتغل بس إذا BOT_IN_WORKER=1)
    if (url.pathname === '/bot/api') return botApiRoute(request, env, botDeps(url.origin));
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
    // «💻 حالة اللابتوب»: تروح مهمة AQSA LIVE موقّعة (D1)، مو الطابور القديم
    if (body.indexOf('"off:status"') >= 0) {
      const handled = await liveStatusButton(env, body);
      if (handled) return new Response('ok', { status: 200 });
    }
    // موافقة صاحب البوت على أمر حساس (مهمة AQSA LIVE)
    if (body.indexOf('"lvok:') >= 0 || body.indexOf('"lvno:') >= 0) {
      const handled = await liveApprovalButton(env, body);
      if (handled) return new Response('ok', { status: 200 });
    }
    // موافقة صاحب البوت على أمر حساس (الطابور القديم)
    if (body.indexOf('"pcok:') >= 0 || body.indexOf('"pcno:') >= 0) {
      const handled = await approvalButton(env, body);
      if (handled) return new Response('ok', { status: 200 });
    }
    // بطاقة D: BOT_IN_WORKER=1 = الوسيط يمسك البوت كله بنفسه. مطفي = يحوّل لـ Apps Script مثل قبل (رجوع فوري).
    if (botInWorker(env)) {
      let update = null;
      try { update = JSON.parse(body); } catch (e) { return new Response('ok', { status: 200 }); }
      ctx.waitUntil(handleBotUpdate(env, update, botDeps(url.origin)).catch(e => console.log('bot', e && e.stack || e)));
      return new Response('ok', { status: 200 });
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
    ctx.waitUntil((async()=>{if(env.OFFICE_KV){
      await healthAlerts({env,db:env.AQSA_LIVE_DB,kv:env.OFFICE_KV,notify:msg=>notifyEvent(env,{kind:'health',audience:'owner',title:'فحص المنظومة',body:String(msg).slice(0,300),link:'#/tools'},{telegram:()=>tellOwner(env,msg)}).then(r=>r.telegram)}).catch(()=>{});
      await recordCronTick(env.OFFICE_KV);
    }})());
    ctx.waitUntil(checkLaptop(env));
    // «ادرسها الليلة»: مطفي إلا SUHAIL_BATCH_ENABLED=1؛ أي خطأ يتسجل ويتجاهل
    if(env.SUHAIL_BATCH_ENABLED==='1')ctx.waitUntil(runBatchCron(env).catch(()=>{}));
    if(notifyEnabled(env))ctx.waitUntil(inAppMorningBrief(env).catch(e=>console.log('app brief',e&&e.message)));
    ctx.waitUntil(syncItp(env, false).catch(e => console.log('itp sync failed', e)));
    // بطاقة D: النشرة الصباحية 7:50 للمدير من الوسيط (بس إذا BOT_IN_WORKER=1)
    ctx.waitUntil(botCron(env, botDeps()).catch(e => console.log('bot cron', e)));
    if(env.TENDER_REGISTER_ENABLED==='1'&&env.TENDER_REGISTER_REMINDERS==='1'&&env.AQSA_LIVE_DB&&env.AQSA_COMPANY_ID&&((env.TG_TOKEN&&env.OWNER_ID)||notifyEnabled(env))){
      ctx.waitUntil((async()=>{
        const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Baghdad',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
        await createTenderRegister(env.AQSA_LIVE_DB).remindOwner(env.AQSA_COMPANY_ID,today,msg=>notifyEvent(env,{kind:/^📋/.test(msg)?'outcome_question':'guarantee_due',audience:/^📋/.test(msg)?'owner':'both',key:'reg:'+today+':'+msg.slice(0,60),
          title:/^📋/.test(msg)?'شنو نتيجة المناقصة؟':'كفالة أو مستمسك قريب الانتهاء',body:msg,link:'#/'},
          {telegram:()=>env.TG_TOKEN&&env.OWNER_ID?tellOwner(env,msg):true}).then(r=>r.telegram));
      })().catch(()=>{}));
    }
  }
};

/** اللي يحتاجه البوت (aqsa-bot) من الوسيط: المناقصات، طابور اللابتوب الموقّع، وآخر نبضة. */
function botDeps(origin) {
  return {
    origin: origin || '',
    async itp(env) {
      let data = null;
      try { data = await syncItp(env, false); } catch (e) { console.log('itp', e); }
      const view=data || JSON.parse((await env.OFFICE_KV.get('itp')) || 'null');
      return view&&env.ITP_RATING_ENABLED==='1'?{...view,items:view.items.filter(x=>x.rating?.color==='green')}:view;
    },
    async laptopPush(env, payload) {
      const r = await pushOfficeCommand(env, payload);
      return r.body;
    },
    async laptopSeen(env) { return Number((await env.OFFICE_KV.get('seen')) || 0); }
  };
}

const OFFLINE_AFTER = 10 * 60 * 1000; // النبضة كل 3 دقايق، فـ 10 دقايق بدون نبضة = انقطع

/** اللابتوب سكت أكثر من 10 دقايق: رسالة وحدة بس (والرجوع ينبّه بـ officePoll). */
async function checkLaptop(env) {
  if (!env.OFFICE_KV) return;
  const seen = Number((await env.OFFICE_KV.get('seen')) || 0);
  if (!seen || Date.now() - seen < OFFLINE_AFTER) return;
  if (await env.OFFICE_KV.get('offline')) return;
  await env.OFFICE_KV.put('offline', String(seen));
  const when = new Date(seen).toLocaleString('ar-IQ', { timeZone: 'Asia/Baghdad', hour: '2-digit', minute: '2-digit', day: 'numeric', month: 'numeric' });
  await notifyEvent(env, { kind: 'laptop_offline', audience: 'owner', key: 'lap-off:' + seen, title: 'اللابتوب انقطع', body: 'آخر اتصال ' + when, link: '#/tools' }, { telegram: () => tellOwner(env, '🔴 اللابتوب انقطع (آخر اتصال ' + when + ').\nيا مطفي، يا نايم، يا الإنترنت مقطوع، يا الشاحن مفصول.\nالأوامر تنتظر وتتنفذ أول ما يرجع.') });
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
  if (data.cmd !== 'wake' && !legacyKvQueueEnabled(env)) {
    if (!liveOn(env)) return legacyQueueUnavailable();
    const sent = await liveLaptop(env, PUSH_TO_LIVE[data.cmd] || data.cmd, data.cmd === 'text' ? { text: String(data.text || '').slice(0, 300) } : {}, 'site', 'الموقع');
    if (!sent.ok) return json(sent, 503);
    await addFeed(env, 'cmd', '🌐 ' + title + (data.cmd === 'text' ? ': ' + String(data.text || '').slice(0, 300) : ''));
    return new Response('ok', { status: 200 });
  }
  const extra = typeof data.text === 'string' && data.cmd === 'text' ? '\n' + data.text.slice(0, 300) : '';
  const time = new Date().toLocaleTimeString('en-GB', { timeZone: 'Asia/Baghdad', hour: '2-digit', minute: '2-digit' });
  // الأمر يروح لطابور اللابتوب (إذا KV مربوط) ورسالة تلغرام بنفس الوقت
  if (env.OFFICE_KV && data.cmd !== 'wake') {
    await enqueue(env, { cmd: data.cmd, text: data.cmd === 'text' ? String(data.text || '').slice(0, 300) : '' });
    await addFeed(env, 'cmd', '🌐 ' + title + (extra ? ':' + extra.replace('\n', ' ') : ''));
  }
  if (data.cmd === 'volup' || data.cmd === 'voldown' || data.cmd === 'volmute') return new Response('ok', { status: 200 });
  const ok = await tellOwner(env, '🖥️ الموقع\n' + title + extra + '\n🕒 ' + time);
  return new Response(ok ? 'ok' : 'telegram error', { status: ok ? 200 : 502 });
}

function pinOk(request, env) {
  return !!env.OFFICE_PIN && request.headers.get('X-Office-Pin') === env.OFFICE_PIN;
}

function botOk(request, env) {
  return !!env.TG_SECRET && request.headers.get('X-Bot-Secret') === env.TG_SECRET;
}

// Legacy OFFICE_KV queue has non-atomic read/modify/write and destructive polling.
// Fail closed by default; only a deliberate temporary compatibility override may enable it.
// Prefer the AQSA LIVE D1 leased job executor for real device tasks.
function legacyKvQueueEnabled(env) {
  return env.LEGACY_KV_QUEUE_ENABLED === 'true';
}
const legacyQueueUnavailable = () => json({
  ok: false, error: 'LEGACY_KV_QUEUE_DISABLED',
  message: 'Unsafe legacy KV task queue is disabled. Use authenticated D1 jobs.'
}, 503);

async function enqueue(env, cmd) {
  if (!legacyKvQueueEnabled(env)) throw new Error('LEGACY_KV_QUEUE_DISABLED');
  const q = JSON.parse((await env.OFFICE_KV.get('queue')) || '[]');
  cmd.id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  q.push(cmd);
  await env.OFFICE_KV.put('queue', JSON.stringify(q.slice(-20)));
  return cmd.id;
}

// ---------------------------------------------------------------- أوامر اللابتوب بـ AQSA LIVE
// الطابور القديم (KV) مطفي. كل أمر للابتوب (البوت، الموقع، Claude/Codex) يصير مهمة D1 موقّعة (laptop_command):
// اللابتوب يسحبها بطلب موقّع بمفتاح الجهاز وينفّذ دالة ثابتة من برنامجه. الحساس ينتظر ✅ صاحب البوت بالتلغرام.
const LIVE_ERRORS = {
  LIVE_DISABLED: 'AQSA LIVE مطفي بالوسيط',
  FACTORY_NOT_CONFIGURED: 'لابتوب حارث ما مربوط: مفاتيح AQSA_FACTORY_DEVICE_ID/SECRET ناقصة بالوسيط',
  DEVICE_NOT_CONFIGURED: 'مفاتيح الجهاز (AQSA_DEVICE_ID/SECRET) ناقصة بالوسيط',
  OP_DISABLED: 'laptop_command مو مضاف لـ AQSA_DEVICE_OPS بالوسيط'
};
// أزرار البوت والموقع اللي اسمها يختلف بمكتبة اللابتوب (print هناك = طباعة مسار)
const PUSH_TO_LIVE = { print: 'print_test', status: 'report_status', docs: 'report_docs' };
const liveOn = env => !laptopLiveError(env);

async function liveLaptop(env, op, args, source, who, target) {
  const factory = target === 'factory';
  const desc = factory ? FACTORY_APPROVE[op] : APPROVE_OPS[op];
  const title = factory ? (desc || 'لابتوب حارث: ' + op) :
    APPROVE_OPS[op] || OFFICE_CMDS[op] || OFFICE_CMDS[Object.keys(PUSH_TO_LIVE).find(k => PUSH_TO_LIVE[k] === op)] || 'أمر المكتبة: ' + op;
  const r = await queueLaptopCommand(env, { op, args, source, title, summary: desc || '', target: factory ? 'factory' : 'office' });
  if (!r.ok) return { ok: false, error: LIVE_ERRORS[r.error] || r.error };
  const seen = r.lastSeen ? r.lastSeen * 1000 : 0;
  if (r.approvalId) {
    // نفس رسالة الموافقة القديمة، والزر يمسك المهمة الموقّعة (ما تتنفذ إلا بعد ✅)
    const pending = await pendingApprovals(env);
    pending.unshift({ id: r.approvalId, op, desc, who, at: Date.now(),
      args: Object.keys(args).slice(0, 6).map(k => k + ': ' + String(args[k]).slice(0, 120)) });
    await env.OFFICE_KV.put('ap:list', JSON.stringify(pending.slice(0, 20)));
    await addFeed(env, 'ask', '🟡 ' + who + ' يطلب: ' + desc + ' (ينتظر موافقتك بالتلغرام)');
    const lines = Object.keys(args).map(k => '• ' + k + ': ' + String(args[k]).slice(0, 300));
    await tellOwner(env, '🟡 ' + who + ' يطلب أمر على ' + (factory ? 'لابتوب حارث' : 'اللابتوب') + ':\n' + desc + ' (' + op + ')' +
      (lines.length ? '\n' + lines.join('\n') : '') + '\n\nما يتنفذ إلا توافق (خلال ساعة).',
      { inline_keyboard: [[{ text: '✅ نفّذ', callback_data: 'lvok:' + r.approvalId }, { text: '❌ ارفض', callback_data: 'lvno:' + r.approvalId }]] });
    return { ok: true, id: r.jobId, awaiting_approval: true, now: Date.now(), seen };
  }
  return { ok: true, id: r.jobId, now: Date.now(), seen };
}

// A staging upload is NOT a print job or a tender automation request.
const REVIEW_UPLOAD_EXT = /\.(?:pdf|doc|docx|xls|xlsx|txt|jpg|jpeg|png|zip)$/i;
const PRINT_UPLOAD_EXT = /\.(?:pdf|doc|docx|xls|xlsx|txt|jpg|jpeg|png)$/i;
function validOfficeFileName(name,cmd){
 return typeof name==='string' && name.length>0 && name.length<=160 &&
  !/[\/\\\u0000-\u001f\u007f]/.test(name) &&
  (cmd==='inboxfile'?REVIEW_UPLOAD_EXT:cmd==='printfile'?PRINT_UPLOAD_EXT:
   cmd==='tender'?/\.(?:xlsx|json)$/i:null)?.test(name)===true;
}
/** ملف base64 (من البوت أو الجلسة) ينحفظ بـ KV برقم ملف، حتى المهمة تحمل الرقم بس. */
async function saveB64File(env, b64) {
  let bytes;
  try {
    const bin = atob(b64);
    bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  } catch (e) { return { ok: false, error: 'bad file' }; }
  if (!bytes.length || bytes.length > UPLOAD_MAX) return { ok: false, error: 'too big' };
  const file = 'f' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  await env.OFFICE_KV.put(file, bytes, { expirationTtl: FILE_TTL });
  return { ok: true, file, size: bytes.length };
}

/** ✅ أو ❌ على أمر حساس بـ AQSA LIVE. صاحب البوت بس، والموافقة تنسجل بـ D1 مربوطة ببصمة الأمر. */
async function liveApprovalButton(env, body) {
  let u;
  try { u = JSON.parse(body); } catch (e) { return false; }
  const cb = u.callback_query;
  if (!cb || typeof cb.data !== 'string' || !/^lv(ok|no):apr-[0-9a-f-]{36}$/.test(cb.data)) return false;
  if (String(cb.from && cb.from.id) !== String(env.OWNER_ID)) {
    await tg(env, 'answerCallbackQuery', { callback_query_id: cb.id, text: 'الموافقة لصاحب البوت بس' });
    return true;
  }
  const ok = cb.data.indexOf('lvok:') === 0;
  const id = cb.data.slice(5);
  const r = await decideLaptopApproval(env, id, ok ? 'approve' : 'reject');
  if (!r.ok) {
    await tg(env, 'answerCallbackQuery', { callback_query_id: cb.id, text: r.error === 'APPROVAL_REPLAY' ? 'الطلب انعالج قبل' : r.error === 'APPROVAL_EXPIRED' ? 'الطلب انتهى' : '⚠️ ' + r.error });
    return true;
  }
  if (env.OFFICE_KV) {
    await dropApproval(env, id);
    await addFeed(env, ok ? 'ok' : 'no', (ok ? '✅ وافقت: ' : '❌ رفضت: ') + (APPROVE_OPS[r.op] || 'أمر حساس'));
  }
  const sentOk = ok && r.state === 'queued';
  await tg(env, 'answerCallbackQuery', { callback_query_id: cb.id, text: !ok ? '❌ انرفض' : sentOk ? '✅ انرسل للابتوب' : '⚠️ ما انرسل (' + (r.state || '') + ')' });
  const msg = cb.message || {};
  if (msg.chat && msg.message_id) {
    await tg(env, 'editMessageText', { chat_id: msg.chat.id, message_id: msg.message_id,
      text: String(msg.text || '').slice(0, 3500) + (!ok ? '\n\n❌ رفضت' : sentOk ? '\n\n✅ وافقت' : '\n\n⚠️ وافقت بس ما انرسل: laptop_command مو بـ AQSA_DEVICE_OPS') });
  }
  return true;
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

/** إرسال أمر طباعة الحزمة للابتوب (نفس ما كان يسويه زر التلغرام). actor.kind 'app' = من التطبيق (نتيجة الطباعة ترجع لصاحب البوت). */
async function sendPackagePrint(env, rec, actor) {
  if (!legacyKvQueueEnabled(env)) {
    if (!liveOn(env)) return { ok: false };
    const args = actor.kind === 'tg' && !actor.owner ? { path: rec.path, chat: actor.id } : { path: rec.path };
    return liveLaptop(env, 'printpath', args, actor.kind === 'app' ? 'site' : 'tg', actor.kind === 'app' ? 'التطبيق' : 'تلغرام');
  }
  await enqueue(env, { cmd: 'printpath', path: rec.path, chat: actor.kind === 'tg' ? actor.id : String(env.OWNER_ID) });
  return { ok: true };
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
  // TG-2: ONE print core shared with the app (print-ready.mjs). With AQSA_APP_NOTIFY off it is the old behaviour exactly.
  const actor = { kind: 'tg', id: who, label: who === String(env.OWNER_ID) ? 'حارث' : 'مقدم الطلب', owner: who === String(env.OWNER_ID) };
  const r = await printReadyPackage(env, { token: cb.data.slice(5), actor, sendPrint: (rec, a) => sendPackagePrint(env, rec, a) });
  await tg(env, 'answerCallbackQuery', { callback_query_id: cb.id,
    text: r.ok ? '🖨️ انرسل للطابعة' : r.code === 'ALREADY' ? 'انعالجت قبل' : '⚠️ ما انرسل: ' + (r.error || 'AQSA LIVE مو جاهز') });
  return true;
}

/** «💻 حالة اللابتوب»: مهمة قراءة بس بـ AQSA LIVE. النتيجة يدزها الوسيط لصاحب البوت لمّا اللابتوب يرد. */
const LIVE_STATUS_ERRORS = {
  LIVE_DISABLED: 'AQSA LIVE مطفي بالوسيط',
  DEVICE_NOT_CONFIGURED: 'مفاتيح الجهاز (AQSA_DEVICE_ID/SECRET) ناقصة بالوسيط',
  OP_DISABLED: 'device_status مو مضاف لـ AQSA_DEVICE_OPS'
};
async function liveStatusButton(env, body) {
  let u;
  try { u = JSON.parse(body); } catch (e) { return false; }
  const cb = u.callback_query;
  if (!cb || cb.data !== 'off:status') return false;
  if (String(cb.from && cb.from.id) !== String(env.OWNER_ID)) {
    await tg(env, 'answerCallbackQuery', { callback_query_id: cb.id, text: 'اللابتوب لصاحب البوت بس' });
    return true;
  }
  let r;
  try { r = await queueOwnerDeviceJob(env, 'device_status'); } catch (e) { r = { ok: false, error: 'LIVE_ERROR' }; }
  if (!r.ok) {
    await tg(env, 'answerCallbackQuery', { callback_query_id: cb.id, text: '⚠️ ما انرسل' });
    await tellOwner(env, '⚠️ ما انرسل «💻 حالة اللابتوب»: ' + (LIVE_STATUS_ERRORS[r.error] || r.error));
    return true;
  }
  await tg(env, 'answerCallbackQuery', { callback_query_id: cb.id, text: '⏳ طلبت الحالة من اللابتوب' });
  const seen = r.lastSeen ? new Date(r.lastSeen * 1000).toLocaleString('en-GB', { timeZone: 'Asia/Baghdad' }) : 'ولا مرة';
  await tellOwner(env, r.online
    ? '⏳ طلبت حالة اللابتوب، الجواب يوصلك خلال دقيقة.'
    : '🔌 اللابتوب مو متصل هسه (آخر إشارة: ' + seen + '). الطلب ينتظر، ويوصلك الجواب أول ما يرجع.');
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
  // The legacy queue is unsafe. Keep pending approvals intact when dispatch is blocked.
  // A Telegram callback is acknowledged, but NO state is mutated and NO command executes.
  if (ok && !legacyKvQueueEnabled(env)) {
    await tg(env, 'answerCallbackQuery', {callback_query_id: cb.id,
      text: 'Old queue disabled; approval remains pending and was not executed'});
    return true;
  }
  // Legacy enabled mode remains transitional only; rejection can always be recorded.
  await env.OFFICE_KV.put('ap:' + id, '', { expirationTtl: 60 });
  await dropApproval(env, id);
  await addFeed(env, ok ? 'ok' : 'no', (ok ? '✅ وافقت: ' : '❌ رفضت: ') + (APPROVE_OPS[JSON.parse(raw).op] || 'أمر حساس'));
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
  let data;
  try { data = await request.json(); } catch (e) { return json({ ok: false, error: 'bad json' }, 400); }
  const r = await pushOfficeCommand(env, data);
  return json(r.body, r.status);
}

/** أمر من البوت للابتوب (Apps Script عبر /office/push، أو aqsa-bot مباشرة). يرجّع {status, body}. */
async function pushOfficeCommand(env, data) {
  const res = (body, status) => ({ status: status || 200, body });
  if (!env.OFFICE_KV) return res({ ok: false, error: 'OFFICE_KV not bound' }, 503);
  if (!data || PUSH_CMDS.indexOf(data.cmd) < 0) return res({ ok: false, error: 'unknown command' }, 400);
  if (!legacyKvQueueEnabled(env)) {
    if (!liveOn(env)) return res({ ok: false, error: 'LEGACY_KV_QUEUE_DISABLED', message: 'Unsafe legacy KV task queue is disabled. Use authenticated D1 jobs.' }, 503);
    const args = {};
    if (data.cmd === 'text') args.text = String(data.text || '').slice(0, 300);
    if (/^-?\d{1,20}$/.test(String(data.chat || '')) && String(data.chat) !== String(env.OWNER_ID)) args.chat = String(data.chat);
    if (FILE_CMDS.indexOf(data.cmd) >= 0) {
      if (typeof data.b64 !== 'string' || !data.b64) return res({ ok: false, error: 'no file' }, 400);
      const f = await saveB64File(env, data.b64);
      if (!f.ok) return res(f, 400);
      args.file = f.file; args.size = f.size;
      args.name = String(data.name || 'ملف').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').slice(0, 120);
    }
    const sent = await liveLaptop(env, PUSH_TO_LIVE[data.cmd] || data.cmd, args, 'tg', 'البوت');
    if (!sent.ok) return res(sent, 503);
    await addFeed(env, 'cmd', '🤖 ' + (OFFICE_CMDS[data.cmd] || data.cmd) + (args.name ? ': ' + args.name : ''));
    return res({ ok: true, seen: sent.seen, now: Date.now() });
  }
  const cmd = { cmd: data.cmd, text: String(data.text || '').slice(0, 300), chat: String(data.chat || '') };
  if (FILE_CMDS.indexOf(data.cmd) >= 0) {
    if (typeof data.b64 !== 'string' || !data.b64) return res({ ok: false, error: 'no file' }, 400);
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
  return res({ ok: true, seen, now: Date.now() });
}

/** Hash each stored upload part so a same-size rewrite cannot silently change a committed document. */
async function officePartDigest(bytes) {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
}

async function officeFile(request, env, url, ctx) {
  if (!pinOk(request, env)) return new Response('forbidden', { status: 403 });
  const key = url.searchParams.get('id') || '';
  if (!/^f[a-z0-9]+$/.test(key) || !env.OFFICE_KV) return new Response('bad id', { status: 400 });
  // STORE-R2 (flag): a committed R2 pointer wins; anything else (old KV uploads) keeps the KV path below.
  if (filesR2Enabled(env) && /^f[a-z0-9]{8,24}$/.test(key)) {
    try {
      const opened = await filesStoreFor(env).openVerified(key);
      if (opened) return new Response(opened.stream, { headers: { 'Content-Type': 'application/octet-stream',
        'Cache-Control': 'no-store, private', 'X-Content-Type-Options': 'nosniff', 'Content-Length': String(opened.pointer.size) } });
    } catch (e) { return json({ ok: false, error: e && e.code || 'FILE_READ_FAILED' }, e && e.status || 500); }
  }
  // File chunks are streamed, never assembled in Worker memory. R1 manifests include SHA-256
  // per part; older manifests without digests remain readable for backwards compatibility.
  const meta = await env.OFFICE_KV.get('m:' + key, { type: 'json' });
  const headers = { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store, private',
    'X-Content-Type-Options': 'nosniff' };
  if (meta) {
    if (!Number.isInteger(meta.parts) || meta.parts < 1 || meta.parts > PART_COUNT ||
        !Number.isSafeInteger(meta.size) || meta.size < meta.parts || meta.size > BIG_MAX ||
        (meta.hashes !== undefined && (!Array.isArray(meta.hashes) || meta.hashes.length !== meta.parts ||
          meta.hashes.some(h => typeof h !== 'string' || !/^[0-9a-f]{64}$/.test(h))))) {
      return json({ ok: false, error: 'INVALID_FILE_MANIFEST' }, 409);
    }
    const stream = typeof FixedLengthStream === 'function' ? new FixedLengthStream(meta.size) : new TransformStream();
    const pump = (async () => {
      const w = stream.writable.getWriter();
      try {
        let total = 0;
        for (let i = 0; i < meta.parts; i++) {
          const b = await env.OFFICE_KV.get(key + '.' + i, { type: 'arrayBuffer' });
          if (!b || b.byteLength < 1 || b.byteLength > PART_MAX) throw new Error('invalid stored part ' + i);
          total += b.byteLength;
          if (total > meta.size) throw new Error('file size exceeded');
          if (meta.hashes && await officePartDigest(b) !== meta.hashes[i]) throw new Error('file integrity mismatch');
          await w.write(new Uint8Array(b));
        }
        if (total !== meta.size) throw new Error('file size mismatch');
        await w.close();
      } catch (e) { await w.abort(e); }
    })();
    if (ctx) ctx.waitUntil(pump);
    return new Response(stream.readable, { headers });
  }
  const bytes = await env.OFFICE_KV.get(key, { type: 'arrayBuffer' });
  if (!bytes) return new Response('gone', { status: 404 });
  // ما نمسحه هنا: إذا انقطع التنزيل اللابتوب يعيد. ينمسح وحده بعد FILE_TTL
  return new Response(bytes, { headers });
}

const json = (obj, status) => new Response(JSON.stringify(obj), { status: status || 200, headers: {
  'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store, private',
  'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer'
} });

async function officePoll(request, env, url) {
  if (!pinOk(request, env)) return new Response('forbidden', { status: 403 });
  if (!env.OFFICE_KV) return new Response('OFFICE_KV not bound', { status: 503 });
  // الطابور القديم مطفي: ما نقرا ولا نفرّغ أوامر. النبضة بس (تنبيه الانقطاع والرجوع)، والأوامر تجي من AQSA LIVE.
  const legacy = legacyKvQueueEnabled(env);
  if (!legacy && url.searchParams.get('beat') !== '1') return json({ cmds: [], legacy: false });
  const raw = legacy ? await env.OFFICE_KV.get('queue') : '[]';
  const cmds = JSON.parse(raw || '[]');
  if (cmds.length) await env.OFFICE_KV.put('queue', '[]');
  if (url.searchParams.get('beat') === '1') {
    await env.OFFICE_KV.put('seen', String(Date.now()));
    // كان منقطع ورجع: نبلّغ مرة وحدة (كتابة KV بس وقت التغيير)
    const off = await env.OFFICE_KV.get('offline');
    if (off) {
      await env.OFFICE_KV.delete('offline');
      const mins = Math.round((Date.now() - Number(off)) / 60000);
      await notifyEvent(env, { kind: 'laptop_online', audience: 'owner', key: 'lap-on:' + off, title: 'اللابتوب رجع', body: 'رجع متصل بعد انقطاع ' + mins + ' دقيقة', link: '#/tools' },
        { telegram: () => tellOwner(env, '🟢 اللابتوب رجع متصل بعد انقطاع ' + mins + ' دقيقة.') });
    }
  }
  return json(legacy ? { cmds } : { cmds: [], legacy: false });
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
    await registerPackage(env, { token: tk, path: data.print.slice(0, 500), chats });
    markup = { inline_keyboard: [[{ text: '🖨️ اطبع الحزمة', callback_data: 'pcpr:' + tk }]] };
  }
  if (env.OFFICE_KV) await addFeed(env, 'done', text);
  const { telegram: ok } = await notifyEvent(env, { kind: markup ? 'print_ready' : 'laptop_result', audience: 'both', key: markup ? 'pp:' + markup.inline_keyboard[0][0].callback_data.slice(5) : undefined,
    title: markup ? 'حزمة جاهزة للطباعة' : 'اللابتوب خلّص', body: text.slice(0, 300), link: '#/' }, {
    telegram: async () => {
      if (toChat) await tellChat(env, chat, '💻 ' + text, markup);
      return tellOwner(env, '💻 اللابتوب\n' + text, markup);
    } });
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
  const r = pinRole(env, pin); // حارث 2026-11-16: رمز المدير يمر إذا SUHAIL_DIRECTOR_FULL=1 (الرموز نفسها ما تتغير)
  return r === 'owner' || (r === 'manager' && directorFull(env)) ? null : json({ ok: false, error: 'owner only' }, 403);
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
  if (bad + 1 === BAD_PIN_LIMIT) await notifyEvent(env, { kind: 'security', audience: 'owner', title: 'رمز المكتب انكتب غلط', body: BAD_PIN_LIMIT + ' مرات. انقفل الدخول ربع ساعة.', link: '#/tools' },
    { telegram: () => tellOwner(env, '⚠️ أحد كتب رمز المكتب غلط ' + BAD_PIN_LIMIT + ' مرات (IP ' + ip + '). انقفل الدخول ربع ساعة.') });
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
  const read = kv ? Number((await kv.get('read:' + role)) || 0) : 0;
  if (role === 'manager') return json({ ok: true, now: Date.now(), kv: !!kv, data: !!(env.API_KEY && env.GAS_URL), role, seen: 0, queued: 0, feed: [], read });
  const [seen, queue, feed, approvals] = kv
    ? await Promise.all([kv.get('seen'), kv.get('queue'), kv.get('feed'), pendingApprovals(env)])
    : [0, '[]', '[]', []];
  return json({ ok: true, now: Date.now(), kv: !!kv, data: !!(env.API_KEY && env.GAS_URL), role: pinRole(env, request.headers.get('X-Office-Pin')), full: pinRole(env, request.headers.get('X-Office-Pin')) === 'manager' && directorFull(env),
    seen: Number(seen || 0), queued: JSON.parse(queue || '[]').length, feed: JSON.parse(feed || '[]'), approvals, read });
}

/** ملف من الموقع: printfile (أي ملف للطباعة) أو tender (طلب مناقصة xlsx). */
async function officeUpload(request, env) {
  if (request.method !== 'POST') return new Response('method', { status: 405 });
  const gate = await pinGate(request, env, request.headers.get('X-Office-Pin'));
  if (gate) return gate;
  const denied = laptopDenied(env, request.headers.get('X-Office-Pin'));
  if (denied) return denied;
  if (!env.OFFICE_KV) return json({ ok: false, error: 'OFFICE_KV not bound' }, 503);
  if (!legacyKvQueueEnabled(env) && !liveOn(env)) return legacyQueueUnavailable();
  let data;
  try { data = await request.json(); } catch (e) { return json({ ok: false, error: 'bad json' }, 400); }
  if (!data || FILE_CMDS.indexOf(data.cmd) < 0) return json({ ok: false, error: 'unknown command' }, 400);
  if(data.cmd!=='voice'&&!validOfficeFileName(data.name,data.cmd))
    return json({ok:false,error:'UNSUPPORTED_OR_UNSAFE_FILE_NAME'},400);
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
  let sent=null;
  if (!legacyKvQueueEnabled(env)) {
    sent = await liveLaptop(env, data.cmd, { file: cmd.file, name: name.replace(/[\u0000-\u001f]/g, '_'), size: bytes.length }, 'site', 'الموقع');
    if (!sent.ok) return json(sent, 503);
  } else await enqueue(env, cmd);
  await addFeed(env, 'cmd', '🌐 ' + OFFICE_CMDS[data.cmd] + ': ' + name);
  if (data.cmd !== 'voice') await tellOwner(env, '🖥️ الموقع\n' + OFFICE_CMDS[data.cmd] + ': ' + name);
  const seen = Number((await env.OFFICE_KV.get('seen')) || 0);
  return json({ ok: true, seen, now: Date.now(),
    id: sent?.id??null,
    awaiting_approval:!!sent?.awaiting_approval,
    queued:true,printed:false });
}

// R1: bound memory use even if a client streams bytes without Content-Length.
async function readOfficeChunk(request) {
  const declared = request.headers.get('content-length');
  if (declared !== null && (!/^[0-9]+$/.test(declared) || Number(declared) < 1 || Number(declared) > PART_MAX)) return null;
  if (!request.body) return null;
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > PART_MAX) {
        await reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(value);
    }
  } catch {
    await reader.cancel().catch(() => {});
    return null;
  }
  if (!total || (declared !== null && Number(declared) !== total)) return null;
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

/** جلسة سُهيل (كوكي + CSRF + نفس الأصل) لصاحبها المالك: بديل عن رمز المكتب لرفع ملفات الطباعة من الموقع. */
async function siteOwner(request, env) {
  if (request.headers.get('X-Office-Pin') || !request.headers.get('cookie')) return false;
  try {
    const origin = new URL(request.url).origin;
    if (request.headers.get('origin') !== origin) return false;
    const session = await liveWorkerFetch(new Request(new URL('/api/aqsa/v1/session', request.url), { headers: request.headers }), env, LIVE_ASSETS);
    if (!session.ok) return false;
    const identity = await session.json();
    return isFullOperator(identity, env) && !!identity.csrf_token && request.headers.get('x-aqsa-csrf') === identity.csrf_token;
  } catch (e) { return false; }
}

/** قطعة من ملف كبير. المعرّف يسويه الموقع (f + حروف صغيرة وأرقام). */
async function officePart(request, env, url) {
  if (request.method !== 'POST') return new Response('method', { status: 405 });
  if (!(await siteOwner(request, env))) {
    const gate = await pinGate(request, env, request.headers.get('X-Office-Pin'));
    if (gate) return gate;
    const denied = laptopDenied(env, request.headers.get('X-Office-Pin'));
    if (denied) return denied;
  }
  if (!env.OFFICE_KV) return json({ ok: false, error: 'OFFICE_KV not bound' }, 503);
  if (!legacyKvQueueEnabled(env) && !liveOn(env)) return legacyQueueUnavailable();
  const id = url.searchParams.get('id') || '';
  const n = Number(url.searchParams.get('n'));
  if (!/^f[a-z0-9]{8,24}$/.test(id) || !Number.isInteger(n) || n < 0 || n >= PART_COUNT) return json({ ok: false, error: 'bad part' }, 400);
  // Best-effort write barrier: after commit a part must not be replaced. KV is eventually
  // consistent, so this does not substitute for a transactional lock across requests.
  if (filesR2Enabled(env)) {
    // STORE-R2: parts go to R2 staging (no 3-day TTL); re-sending a part before commit = resume.
    const bytes = await readOfficeChunk(request);
    if (!bytes) return json({ ok: false, error: 'bad size' }, 413);
    try {
      const part = await filesStoreFor(env).putPart(id, n, bytes);
      return json({ ok: true, store: 'r2', n: part.n, size: part.size, sha256: part.sha256 });
    } catch (e) { return json({ ok: false, error: e && e.code || 'PART_WRITE_FAILED' }, e && e.status || 500); }
  }
  if (await env.OFFICE_KV.get('m:' + id)) return json({ ok: false, error: 'UPLOAD_ALREADY_COMMITTED' }, 409);
  const bytes = await readOfficeChunk(request);
  if (!bytes) return json({ ok: false, error: 'bad size' }, 413);
  await env.OFFICE_KV.put(id + '.' + n, bytes, { expirationTtl: FILE_TTL });
  return json({ ok: true });
}

/** STORE-R2 (علم): شنو القطع اللي وصلت، حتى الموقع يكمّل الرفع من وين انقطع. */
async function officeParts(request, env, url) {
  if (request.method !== 'GET') return new Response('method', { status: 405 });
  if (!(await siteOwner(request, env))) {
    const gate = await pinGate(request, env, request.headers.get('X-Office-Pin'));
    if (gate) return gate;
    const denied = laptopDenied(env, request.headers.get('X-Office-Pin'));
    if (denied) return denied;
  }
  try { return json({ ok: true, ...(await filesStoreFor(env).partsStatus(url.searchParams.get('id') || '')) }); }
  catch (e) { return json({ ok: false, error: e && e.code || 'PARTS_STATUS_FAILED' }, e && e.status || 500); }
}

function filesStoreFor(env) {
  return createR2FilesStore({ bucket: env.SUHAIL_FILES_BUCKET, db: env.AQSA_LIVE_DB || null });
}

/** كل القطع وصلت: نتأكد منها ونحط الملف بطابور اللابتوب. */
async function officeCommit(request, env) {
  if (request.method !== 'POST') return new Response('method', { status: 405 });
  if (!(await siteOwner(request, env))) {
    const gate = await pinGate(request, env, request.headers.get('X-Office-Pin'));
    if (gate) return gate;
    const denied = laptopDenied(env, request.headers.get('X-Office-Pin'));
    if (denied) return denied;
  }
  if (!env.OFFICE_KV) return json({ ok: false, error: 'OFFICE_KV not bound' }, 503);
  if (!legacyKvQueueEnabled(env) && !liveOn(env)) return legacyQueueUnavailable();
  let data;
  try { data = await request.json(); } catch (e) { return json({ ok: false, error: 'bad json' }, 400); }
  if (!data || FILE_CMDS.indexOf(data.cmd) < 0) return json({ ok: false, error: 'unknown command' }, 400);
  const id = String(data.id || ''), parts = Number(data.parts), size = Number(data.size);
  if (!/^f[a-z0-9]{8,24}$/.test(id) || !Number.isInteger(parts) || parts < 1 || parts > PART_COUNT) return json({ ok: false, error: 'bad id' }, 400);
  if (!Number.isSafeInteger(size) || size<=0 || size>BIG_MAX) return json({ok:false,error:'too big'},413);
  if(size>parts*PART_MAX || size<parts)return json({ok:false,error:'INCONSISTENT_SIZE'},400);
  if(data.cmd!=='voice'&&!validOfficeFileName(data.name,data.cmd))
    return json({ok:false,error:'UNSUPPORTED_OR_UNSAFE_FILE_NAME'},400);
  const name = String(data.name || 'ملف').replace(/[\\/:*?"<>|]/g, '_').slice(0, 120);
  if (data.cmd === 'tender' && !/\.(xlsx|json)$/i.test(name)) return json({ ok: false, error: 'xlsx only' }, 400);
  // R1: verify actual stored byte lengths, not just KV listing or a browser-declared size.
  // Read one chunk at a time to avoid assembling the whole 150MiB file in Worker memory.
  // Do not publish a manifest or queue a job until every byte is accounted for.
  let stored = null;
  if (filesR2Enabled(env)) {
    // STORE-R2: verify each part digest, hash the whole file while streaming, write files/<sha256> once.
    try {
      stored = await filesStoreFor(env).commit({ id, parts, size, name, uploader: 'owner',
        companyId: env.AQSA_COMPANY_ID || null, tenderId: typeof data.tender_id === 'string' ? data.tender_id.slice(0, 80) : null });
    } catch (e) { return json({ ok: false, error: e && e.code || 'COMMIT_FAILED' }, e && e.status || 500); }
  } else {
  let actualSize = 0;
  const hashes = [];
  for (let i = 0; i < parts; i++) {
    const bytes = await env.OFFICE_KV.get(id + '.' + i, { type: 'arrayBuffer' });
    if (!bytes) return json({ ok: false, error: 'missing part ' + i }, 409);
    const length = bytes.byteLength;
    if (length <= 0 || length > PART_MAX) return json({ ok: false, error: 'INVALID_PART_SIZE' }, 409);
    actualSize += length;
    if (actualSize > size) return json({ ok: false, error: 'FILE_SIZE_MISMATCH' }, 409);
    hashes.push(await officePartDigest(bytes));
  }
  if (actualSize !== size) return json({ ok: false, error: 'FILE_SIZE_MISMATCH' }, 409);
  await env.OFFICE_KV.put('m:' + id, JSON.stringify({ parts, size, hashes }), { expirationTtl: FILE_TTL });
  }
  const cmd = { cmd: data.cmd, text: '', chat: '', name, file: id };
  let sent=null;
  if (!legacyKvQueueEnabled(env)) {
    sent = await liveLaptop(env, data.cmd, { file: id, name: name.replace(/[\u0000-\u001f]/g, '_'), size }, 'site', 'الموقع');
    if (!sent.ok) return json(sent, 503);
  } else await enqueue(env, cmd);
  const mb = (size / 1048576).toFixed(1);
  await addFeed(env, 'cmd', '🌐 ' + OFFICE_CMDS[data.cmd] + ': ' + name + ' (' + mb + ' ميغا)');
  await tellOwner(env, '🖥️ الموقع\n' + OFFICE_CMDS[data.cmd] + ': ' + name + ' (' + mb + ' ميغا)');
  const seen = Number((await env.OFFICE_KV.get('seen')) || 0);
  return json({ ok: true, seen, now: Date.now(),
    id: sent?.id??null,
    awaiting_approval:!!sent?.awaiting_approval,
    queued:true,printed:false,
    ...(stored ? { store: 'r2', file_id: id, sha256: stored.sha256, deduped: stored.deduped } : {}) });
}

// ---------------------------------------------------------------- منصة المناقصات (itp.iq)

const ITP_API = 'https://api.itp.iq/api/bus/tenders/get';
const ITP_EVERY = 30 * 60 * 1000;
const ITP_GOVS = ['كركوك', 'نينوى', 'صلاح الدين', 'بغداد'];
const REST_GOV = 'المتبقي'; // باقي المحافظات (ويه الأنبار): قسم لحاله، ما ينضم للمحافظات الأساسية
// المنصة ما بيها حقل محافظة: نعرفها من العنوان، بعدين مكان شراء الوثائق، بعدين اسم الجهة وجهاتها الأعلى.
// باقي المحافظات (ويه الأنبار) بـ REST_WORDS وتنخزن بقسم «المتبقي». اللي ما ينعرف (وزارات ودوائر مركزية) = «مركزي».
const GOV_WORDS = {
  'كركوك': ['كركوك', 'الحويجة', 'داقوق', 'الدبس', 'دبس', 'التون كوبري', 'آلتون كوبري', 'الزاب', 'تازة', 'نفط الشمال', 'غاز الشمال'],
  'نينوى': ['نينوى', 'نينوي', 'الموصل', 'موصل', 'تلعفر', 'سنجار', 'الحمدانية', 'بعشيقة', 'القيارة', 'ربيعة', 'البعاج', 'الحضر', 'مخمور', 'تلكيف', 'ام الربيعين'],
  'صلاح الدين': ['صلاح الدين', 'تكريت', 'سامراء', 'بيجي', 'بيجى', 'الشرقاط', 'الدجيل', 'بلد', 'طوزخورماتو', 'الطوز', 'الضلوعية', 'الاسحاقي', 'مصافي الشمال'],
  'بغداد': ['بغداد', 'الكرخ', 'الرصافة', 'الدورة', 'الكاظمية', 'الاعظمية', 'ابو غريب', 'المحمودية', 'الطارمية', 'المدائن', 'التاجي', 'اليوسفية', 'الزعفرانية', 'مدينة الصدر', 'المنصور', 'الحسينية', 'مصافي الوسط']
};
const REST_WORDS = {
  'الأنبار': ['الانبار', 'الرمادي', 'الفلوجة', 'هيت', 'حديثة', 'القائم', 'عانة', 'راوة', 'الرطبة', 'الخالدية', 'الحبانية', 'الكرمة', 'العامرية'],
  'البصرة': ['البصرة', 'بصرة', 'الزبير', 'الفاو', 'ام قصر', 'مصافي الجنوب', 'نفط الجنوب', 'غاز الجنوب', 'نفط البصرة'],
  'ذي قار': ['ذي قار', 'الناصرية', 'نفط ذي قار'],
  'ميسان': ['ميسان', 'العمارة', 'نفط ميسان'],
  'واسط': ['واسط', 'الكوت', 'النعمانية'],
  'القادسية': ['الديوانية', 'القادسية'],
  'النجف': ['النجف'], 'كربلاء': ['كربلاء'], 'بابل': ['بابل', 'الحلة', 'المسيب'], 'المثنى': ['المثنى', 'السماوة'],
  'ديالى': ['ديالى', 'بعقوبة', 'الخالص', 'المقدادية'],
  'أربيل': ['اربيل'], 'السليمانية': ['السليمانية'], 'دهوك': ['دهوك'], 'حلبجة': ['حلبجة'],
  'الفرات الأوسط': ['الفرات الاوسط']
};
const normAr = s => String(s || '').replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/\s+/g, ' ');
const GOV_INDEX = Object.keys(GOV_WORDS).flatMap(g => GOV_WORDS[g].map(w => [normAr(w), g, '']))
  .concat(Object.keys(REST_WORDS).flatMap(g => REST_WORDS[g].map(w => [normAr(w), REST_GOV, g])));

function firstGov(text) {
  const t = normAr(text);
  let best = null, at = Infinity;
  for (const [w, g, sub] of GOV_INDEX) { const i = t.indexOf(w); if (i >= 0 && i < at) { at = i; best = { gov: g, sub }; } }
  return best;
}

function govOf(x) {
  const chain = [];
  for (let o = x.organization; o; o = o.parentOrganization) chain.push(o.name);
  for (const f of [x.title, x.documentPurchasePlace, chain.join(' / ')]) { const g = firstGov(f); if (g) return g; }
  return { gov: 'مركزي', sub: '' };
}

// تاريخ ووقت بغداد (UTC+3 طول السنة)
function bgd(iso, withTime) {
  if (!iso) return '';
  const d = new Date(Date.parse(iso) + 3 * 3600 * 1000).toISOString();
  return withTime ? d.slice(0, 10) + ' ' + d.slice(11, 16) : d.slice(0, 10);
}

function slimItp(x, g) {
  const chain = [];
  for (let o = x.organization; o; o = o.parentOrganization) chain.push(o.name);
  const ad = (x.tenderFiles || []).find(f => f.type === 'AdDocument') || (x.tenderFiles || [])[0];
  return {
    id: x.tenderId, title: String(x.title || '').trim(), type: x.type || '', subject: x.subject || '', number: String(x.number || '').trim(),
    entity: chain[0] || '', ministry: chain.length > 1 ? chain[chain.length - 1] : '', place: String(x.documentPurchasePlace || '').trim().slice(0, 200),
    cost: x.estimatedCost || '', cur: x.currencyCode || 'IQD', doc: x.documentPrice || '',
    publish: bgd(x.publishDate), close: bgd(x.closeDate, true), gov: g.gov, sub: g.sub,
    tags: (x.tags || []).map(t => t.name).slice(0, 5), pdf: ad ? ad.url : '', ext: x.extensionCount || 0, rep: x.republishCount || 0
  };
}

/** يسحب كل المناقصات المفتوحة (الغلق من اليوم وجاي) ويخزن الكل بـ KV (المحافظات الأربع، مركزي، والمتبقي). */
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
    items.push(slimItp(x, govOf(x)));
  }
  // ITP_RATING_COMPUTE (V3، 2026-11-15): التقييم ينحسب ويبين بالتطبيق بس، والتنبيهات والنشرة تبقى مثل ما هي (ما تتصفى على 🟢 إلا بـ ITP_RATING_ENABLED).
  if(env.ITP_RATING_ENABLED==='1'||env.ITP_RATING_COMPUTE==='1'){const cfg=ratingConfig(env);for(const t of items)t.rating=rateTender(t,RATING_FACTS,cfg);}
  items.sort((a, b) => a.close < b.close ? -1 : a.close > b.close ? 1 : 0);
  const data = { at: Date.now(), open: all.filter(x => x.status === 'Published').length, items };
  await kv.put('itp', JSON.stringify(data));
  // Card F: register observed tenders only; never infer submission or outcomes.
  if(env.TENDER_REGISTER_ENABLED==='1'&&env.AQSA_LIVE_DB&&env.AQSA_COMPANY_ID){
    try{await createTenderRegister(env.AQSA_LIVE_DB).seen(env.AQSA_COMPANY_ID,items.slice(0,1000));}
    catch(_){await kv.put('register:last-sync-error',new Date().toISOString());}
  }

  await alertNewItp(env, items);
  return data;
}

/** رسالة وحدة بالمناقصات الجديدة بالمحافظات الخمس (أول مرة بس يحفظ الموجود). */
async function alertNewItp(env, items) {
  const kv = env.OFFICE_KV;
  const mine = items.filter(t => ITP_GOVS.indexOf(t.gov) >= 0);
  const rated=env.ITP_RATING_ENABLED==='1';
  const prevRaw = await kv.get('itp:seen');
  const prev = new Set(JSON.parse(prevRaw || '[]'));
  const fresh = mine.filter(t => !prev.has(t.id));
  const eligible=rated?fresh.filter(t=>t.rating?.color==='green'):fresh;
  const yellow=rated?fresh.filter(t=>t.rating?.color==='yellow').length:0;
  if (!fresh.length && prevRaw) return;
  await kv.put('itp:seen', JSON.stringify(Array.from(new Set(mine.map(t => t.id).concat(Array.from(prev)))).slice(0, 600)));
  if (prevRaw && fresh.length) {
    // للتطبيق: شارة «جديد» وجرس الإشعارات (أول مرة ما نعلّم الموجود كله جديد)
    const now = Date.now();
    const news = JSON.parse((await kv.get('itp:new')) || '[]');
    await kv.put('itp:new', JSON.stringify(eligible.map(t => ({ id: t.id, t: now })).concat(news).slice(0, NEW_MAX)));
    const kirkuk = eligible.filter(t => t.gov === 'كركوك').length;
    await addFeed(env, 'itp', '📢 ' + (rated?eligible.length:fresh.length) + (rated?' مناقصة جديدة مناسبة للفتح':' مناقصة جديدة بالمنصة') + (rated?' (🟡 ناقصة '+yellow+')':'') + (kirkuk ? ' (كركوك ' + kirkuk + ')' : '') + ': ' + (eligible[0]?.title.slice(0,80)||'راجع لوحة سُهيل'));
  }
  // TG-5: the same new-tender alert in the app bell (once per batch; Telegram below is unchanged).
  if (prevRaw && eligible.length && notifyEnabled(env)) {
    const ids = eligible.map(t => String(t.id)).sort();
    const first = eligible.slice().sort((a, b) => (a.gov === 'كركوك' ? 0 : 1) - (b.gov === 'كركوك' ? 0 : 1))[0];
    await notifyEvent(env, { kind: 'tender_new', audience: 'both', key: 'itp:' + ids.slice(0, 3).join('-') + ':' + ids.length,
      title: eligible.length === 1 ? 'مناقصة جديدة تناسبنا' : eligible.length + ' مناقصات جديدة تناسبنا',
      body: String(first.title || '').slice(0, 120) + (first.gov ? ' — ' + first.gov : ''), link: eligible.length === 1 ? '#/tender/' + encodeURIComponent(first.id) : '#/tenders' });
  }
  if (!prevRaw || env.ITP_ALERTS === '0' || !env.TG_TOKEN || !env.OWNER_ID || (rated&&!eligible.length)) return;
  const order = t => (t.gov === 'كركوك' ? 0 : 1);
  eligible.sort((a, b) => order(a) - order(b));
  const lines = eligible.slice(0, 15).map(t => '• ' + t.gov + ' | ' + t.title.slice(0, 90) + '\n  ' + t.entity.slice(0, 70) +
    (t.cost ? ' | ' + Number(t.cost).toLocaleString('en-US') : '') + ' | غلق ' + t.close.slice(0, 10) + '\n  https://itp.iq/BUSINESS/tenders/' + t.id);
  const text = '📢 مناقصات جديدة بالمنصة (' + eligible.length + ')' + (rated?' 🟡 مؤجلة: '+yellow:'') + ':\n\n' + lines.join('\n') +
    (eligible.length > 15 ? '\n\n…والباقي بالموقع' : '');
  await tellOwner(env, text);
  // المدير ياخذ نفس التنبيه (طلب حارث 2026-10-31). الوسيط ما يعرف رقم المدير، فيمر بـ notify مال Apps Script.
  // ITP_ALERTS_MANAGER=0 يطفيه.
  if (env.ITP_ALERTS_MANAGER !== '0') await tellManagerViaBot(env, text);
}

/** رسالة للمدير عبر Apps Script (notify → MANAGER_ID بـ Script Properties). نص عادي، فنهرّب HTML. */
async function tellManagerViaBot(env, text) {
  // بطاقة D: البوت بالوسيط يعرف المدير (KV bot:cfg)، فيدز مباشرة
  if (botInWorker(env)) {
    const mgr = await botManagerId(env).catch(() => '');
    if (mgr && env.TG_TOKEN) await tellChat(env, mgr, text);
    return;
  }
  if (!env.API_KEY || !env.GAS_URL) return;
  const safe = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  try {
    await fetch(env.GAS_URL, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'notify', target: 'manager', text: safe, api_key: env.API_KEY })
    });
  } catch (e) {
    console.log('manager alert', e);
  }
}

async function itpData(env, fresh) {
  if (!env.OFFICE_KV) return json({ ok: false, error: 'OFFICE_KV not bound' }, 503);
  let data = null;
  try { data = await syncItp(env, fresh); } catch (e) { console.log('itp', e); }
  if (!data) data = JSON.parse((await env.OFFICE_KV.get('itp')) || 'null');
  if (!data) return json({ ok: false, error: 'itp not synced yet' }, 503);
  const news = JSON.parse((await env.OFFICE_KV.get('itp:new')) || '[]');
  return json(Object.assign({ ok: true, news }, data));
}

const DATA_TTL = 120; // ثانيتين دقيقة: Apps Script بطيء، فنخزن النتيجة شوية

/** قراءة بس من جدول البوت. ما نرجّع معرّفات تلغرام ولا مجلدات الدرايف. */
async function officeData(request, env, url) {
  const gate = await pinGate(request, env, request.headers.get('X-Office-Pin'));
  if (gate) return gate;
  const what = url.searchParams.get('what');
  if (what === 'itp') return itpData(env, url.searchParams.get('fresh') === '1');
  if (what !== 'tenders' && what !== 'requests') return json({ ok: false, error: 'bad what' }, 400);
  if (what === 'requests' && !['owner', ...(directorFull(env) ? ['manager'] : [])].includes(pinRole(env, request.headers.get('X-Office-Pin')))) return json({ ok: false, error: 'owner only' }, 403);
  // بطاقة D: القائمة المنتقاة (tenders_sync) من KV إذا البوت بالوسيط
  if (what === 'tenders' && botInWorker(env)) {
    const list = JSON.parse((await env.OFFICE_KV.get('bot:tenders')) || '[]');
    return json({ ok: true, at: Date.now(), items: list.map(t => ({ key: t.key, title: t.title, entity: t.entity, number: t.number, gov: t.gov,
      category: t.category, cost: t.cost, closing: t.closing, link: t.link, fit: t.fit, notes: t.notes, status: t.status, added: t.added })) });
  }
  // بطاقة D: الطلبات من D1 إذا البوت بالوسيط
  if (what === 'requests' && botInWorker(env)) {
    const rows = await botRecentRequests(env, 60).catch(() => null);
    if (!rows) return json({ ok: false, error: 'requests db unavailable' }, 503);
    return json({ ok: true, at: Date.now(), items: rows.map(r => ({ id: r.id, created: r.created, type: r.type, requester: r.requester,
      company: r.company, number: r.number, entity: r.entity, notes: String(r.notes || '').slice(0, 400), status: r.status, updated: r.updated })) });
  }
  if (!env.API_KEY || !env.GAS_URL) return json({ ok: false, error: 'API_KEY not set' }, 503);
  const cacheKey = new Request('https://office.cache/' + what);
  const cache = caches.default;
  if (url.searchParams.get('fresh') !== '1') {
    const hit = await cache.match(cacheKey);
    if (hit) {
      const safe = new Response(hit.body, hit);
      safe.headers.set('Cache-Control', 'no-store, private');
      return safe;
    }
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
  // Browser/proxy must not cache PIN-protected data. Keep the optimization
  // inside Workers Cache API only; always return a no-store response to users.
  const internal = out.clone();
  internal.headers.set('Cache-Control', 'public, max-age=' + DATA_TTL);
  await cache.put(cacheKey, internal);
  return out;
}

// ---------------------------------------------------------------- إيد Claude

/** منو دا يطلب: 'Claude' (PC_KEY) أو 'Codex' (CODEX_KEY، مفتاح لحاله حتى ينسحب بدون ما يوكف Claude) أو null. */
function pcWho(request, env) {
  const k = request.headers.get('X-PC-Key');
  if (!k) return null;
  if (env.PC_KEY && k === env.PC_KEY) return 'Claude';
  if (env.CODEX_KEY && k === env.CODEX_KEY) return 'Codex';
  return null;
}

function pcOk(request, env) {
  return !!pcWho(request, env);
}

async function pcRoute(request, env, url) {
  if (!env.OFFICE_KV) return json({ ok: false, error: 'OFFICE_KV not bound' }, 503);
  const id = url.searchParams.get('id') || '';
  const path = url.pathname;
  if (path === '/pc/cmd' && request.method === 'POST') {
    if (!pcOk(request, env)) return new Response('forbidden', { status: 403 });
    let data;
    try { data = await request.json(); } catch (e) { return json({ ok: false, error: 'bad json' }, 400); }
    if (data && data.target === 'factory') {
      const out = await factoryEnqueue(env, data.op, data.args || {}, 'pc', pcWho(request, env));
      return json(out, out.ok ? 200 : 400);
    }
    if (!data || (PC_OPS.indexOf(data.op) < 0 && !APPROVE_OPS[data.op])) return json({ ok: false, error: 'unknown op' }, 400);
    const out = await pcEnqueue(env, data.op, data.args || {}, pcWho(request, env));
    return json(out, out.ok ? 200 : 400);
  }
  if (path === '/pc/number' && request.method === 'POST') {
    // رمز المدير ما يوصل هنا؛ بس PC_KEY / CODEX_KEY (صاحب البوت)
    if (!pcOk(request, env)) return new Response('forbidden', { status: 403 });
    let data;
    try { data = await request.json(); } catch (e) { return json({ ok: false, error: 'bad json' }, 400); }
    const out = await outgoingForOwner(env, data, pcWho(request, env));
    return json(out.body, out.status);
  }
  if (path === '/pc/ai') return aiRoute(request, env, pcWho(request, env));
  if (path === '/pc/result' && request.method === 'GET') {
    if (!pcOk(request, env)) return new Response('forbidden', { status: 403 });
    if (/^job-[0-9a-f-]{36}$/.test(id)) return json(await laptopJobView(env, id));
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

/** أمر للابتوب حارث (المصنع). ملف base64 من الجلسة ينحفظ بـ KV والمهمة تحمل رقمه. */
async function factoryEnqueue(env, op, args, source, who) {
  if (FACTORY_OPS.indexOf(op) < 0) return { ok: false, error: 'unknown op' };
  const a = Object.assign({}, args && typeof args === 'object' ? args : {});
  if (typeof a.b64 === 'string' && FACTORY_FILE_OPS.indexOf(op) >= 0) {
    const f = await saveB64File(env, a.b64);
    if (!f.ok) return f;
    delete a.b64;
    a.file = f.file; a.size = f.size;
  }
  return liveLaptop(env, op, a, source, who, 'factory');
}

/** يحط أمر من المكتبة بطابور اللابتوب. الحساس يروح لصاحب البوت يوافق عليه أول. who: منو طلبه (Claude أو الموقع). */
async function pcEnqueue(env, op, args, who) {
  if (!legacyKvQueueEnabled(env)) {
    if (!liveOn(env)) return { ok: false, error: 'LEGACY_KV_QUEUE_DISABLED' };
    // ملف من الجلسة (put، طلب مناقصة): ينحفظ بـ KV والمهمة تحمل رقمه بس، واللابتوب يسحبه بطلب موقّع
    const a = Object.assign({}, args);
    if (typeof a.b64 === 'string' && (op === 'put' || op === 'tender')) {
      const f = await saveB64File(env, a.b64);
      if (!f.ok) return f;
      delete a.b64;
      a.file = f.file; a.size = f.size;
    }
    return liveLaptop(env, op, a, who === 'NEXUS' ? 'site' : 'pc', who);
  }
  const cmd = { cmd: 'pc', op };
  const raw = JSON.stringify(args);
  cmd.id = 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  if (APPROVE_OPS[op]) {
    if (raw.length > 2000) return { ok: false, error: 'args too long' };
    cmd.args = args;
    await env.OFFICE_KV.put('ap:' + cmd.id, JSON.stringify(cmd), { expirationTtl: APPROVAL_TTL });
    const pending = await pendingApprovals(env);
    pending.unshift({ id: cmd.id, op, desc: APPROVE_OPS[op], who, at: Date.now(),
      args: Object.keys(args).slice(0, 6).map(k => k + ': ' + String(args[k]).slice(0, 120)) });
    await env.OFFICE_KV.put('ap:list', JSON.stringify(pending.slice(0, 20)));
    await addFeed(env, 'ask', '🟡 ' + who + ' يطلب: ' + APPROVE_OPS[op] + ' (ينتظر موافقتك بالتلغرام)');
    const lines = Object.keys(args).map(k => '• ' + k + ': ' + String(args[k]).slice(0, 300));
    await tellOwner(env, '🟡 ' + who + ' يطلب أمر على اللابتوب:\n' + APPROVE_OPS[op] + ' (' + op + ')' +
      (lines.length ? '\n' + lines.join('\n') : '') + '\n\nما يتنفذ إلا توافق (خلال ساعة).',
      { inline_keyboard: [[{ text: '✅ نفّذ', callback_data: 'pcok:' + cmd.id }, { text: '❌ ارفض', callback_data: 'pcno:' + cmd.id }]] });
    return { ok: true, id: cmd.id, awaiting_approval: true, now: Date.now(), seen: Number((await env.OFFICE_KV.get('seen')) || 0) };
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
  return { ok: true, id: cmd.id, seen: Number((await env.OFFICE_KV.get('seen')) || 0), now: Date.now() };
}

// ---------------------------------------------------------------- قرار المدير: ندخل / لا ندخل

const DEC_MAX = 300;
const DECISIONS = { enter: 'ندخل', skip: 'لا ندخل' };

/**
 * GET: القرارات (الأحدث أول) وتقييمات Claude للمناقصات (الحكم يوصل للمدير، فيشوفه هو وحارث).
 * POST {tender, title, decision: enter|skip, note}: المدير بس (MANAGER_PIN). ينسجل منو وشوكت، ويوصل لحارث.
 */
async function officeDecide(request, env) {
  const pin = request.headers.get('X-Office-Pin');
  const gate = await pinGate(request, env, pin);
  if (gate) return gate;
  if (!env.OFFICE_KV) return json({ ok: false, error: 'OFFICE_KV not bound' }, 503);
  if (request.method === 'GET') return json(await readDecisionsData(env));
  if (request.method !== 'POST') return new Response('method', { status: 405 });
  if (pinRole(env, pin) !== 'manager') return json({ ok: false, error: 'القرار للمدير بس' }, 403);
  let d;
  try { d = await request.json(); } catch (e) { return json({ ok: false, error: 'bad json' }, 400); }
  return recordManagerDecision(env, d);
}

/** GET core shared by the legacy PIN route and the V3 session route: decisions (newest first) + Claude tender evaluations. */
async function readDecisionsData(env) {
  const list = JSON.parse((await env.OFFICE_KV.get('dec:list')) || '[]');
  const evals = (await aiJobs(env)).filter(j => j.ref && j.ref.tender && j.status !== 'cancel')
    .map(j => ({ id: j.id, tender: j.ref.tender, title: j.title, purpose: j.purpose || 'general', status: j.status, result: String(j.result || '').slice(0, j.purpose === 'tender_analysis' ? 20000 : 3000), at: j.at, upd: j.upd }));
  return { ok: true, decisions: list, evals };
}

/**
 * The ONE place a manager decision is validated, bound (AQSA LIVE gate, fail-closed), stored and announced.
 * Authentication/authorization is the caller's job (PIN route: MANAGER_PIN; V3 route: director session).
 * d = {tender, title, decision, note, company, analysis_job_id, analysis_reviewed}. Returns a Response.
 */
async function recordManagerDecision(env, d) {
  if (!env.OFFICE_KV) return json({ ok: false, error: 'OFFICE_KV not bound' }, 503);
  const kv = env.OFFICE_KV;
  const list = JSON.parse((await kv.get('dec:list')) || '[]');
  const tender = String((d && d.tender) || '');
  if (!/^[\w-]{1,64}$/.test(tender) || !DECISIONS[d.decision]) return json({ ok: false, error: 'bad decision' }, 400);
  const rec = { tender, title: String(d.title || '').trim().slice(0, 200), decision: d.decision,
    note: String(d.note || '').trim().slice(0, 500), by: 'manager', at: Date.now() };
  // AQSA LIVE (إذا مفعّل): نفس القرار ينربط بالمناقصة والشركة والتحليل حتى تجهيز الحزمة يتأكد منه. ماكو طريق ثاني للقرار.
  // Never acknowledge an authoritative management decision if its D1 binding
  // failed. A prior enter can otherwise remain usable after the manager says skip.
  // Skip writes a fail-closed KV guard before D1 (see decisions.mjs).
  try {
    const bound = await bindManagerDecision(env, {
      tenderId: tender, decision: d.decision,
      companyId: typeof d.company === 'string' ? d.company.slice(0, 120) : '',
      analysisJobId: d.analysis_job_id, analysisReviewed: d.analysis_reviewed === true
    });
    if (bound) rec.bound = { id: bound.decision_id || null, company: bound.company_id || null, ok: !!bound.bindable,
      why: bound.reason || (bound.analysis_hash ? null : 'no_analysis') };
  } catch (e) {
    const reviewMissing = e?.message === 'MANAGER_REVIEWED_ANALYSIS_REQUIRED';
    console.warn('manager decision NOT committed to D1:', e?.message || 'unknown');
    return json({ ok: false, error: reviewMissing ? 'MANAGER_REVIEWED_ANALYSIS_REQUIRED' : 'MANAGEMENT_DECISION_NOT_CONFIRMED',
      retry_required: true, operations_must_pause: !reviewMissing }, reviewMissing ? 422 : 503);
  }
  // Authoritative D1+Durable Object was already committed above.
  // Do not answer 500/503 for an accepted decision just because an optional
  // legacy feed or Telegram notification failed afterwards.
  const warnings=[];
  list.unshift(rec);
  try {
    await kv.put('dec:list', JSON.stringify(list.slice(0, DEC_MAX)));
  } catch (e) {
    if (env.AQSA_LIVE_ENABLED !== '1') return json({ok:false,error:'LEGACY_DECISION_NOT_SAVED'},503);
    warnings.push('legacy_decision_list_not_updated');
    console.warn('legacy decision list not updated after authoritative commit',e?.message||'unknown');
  }
  try {
    await addFeed(env, 'dec', '⚖️ المدير قرر: ' + DECISIONS[rec.decision] + ' · ' + (rec.title || tender) + (rec.note ? ' (' + rec.note.slice(0, 80) + ')' : ''));
  } catch (e) {
    warnings.push('activity_feed_notification_failed');
    console.warn('decision activity feed notification failed',e?.message||'unknown');
  }
  await notifyEvent(env, { kind: 'decision_made', audience: 'owner', key: 'dec:' + tender + ':' + rec.at, title: 'المدير قرر: ' + DECISIONS[rec.decision],
    body: (rec.title || tender) + (rec.note ? ' — ' + rec.note.slice(0, 120) : ''), link: '#/tender/' + encodeURIComponent(tender) });
  if (env.TG_TOKEN && env.OWNER_ID) {
    try {
      await tellOwner(env, '⚖️ المدير قرر: ' + DECISIONS[rec.decision] + '\n' + (rec.title || tender) + (rec.note ? '\n' + rec.note : '') +
        '\nhttps://itp.iq/BUSINESS/tenders/' + tender);
    } catch (e) {
      warnings.push('telegram_notification_failed');
      console.warn('manager decision Telegram notification failed',e?.message||'unknown');
    }
  }
  return json({ok:true,decision:rec,authoritative:!!rec.bound?.id,
    mode:env.AQSA_LIVE_ENABLED==='1'?'live_bound':'legacy_record_only',
    ...(warnings.length?{warnings}: {})});
}

/** آخر مرة الدور قرا الإشعارات: كتابة وحدة لكل «اعتبرها مقروءة»، حتى الموبايل والكمبيوتر يتطابقون. */
async function officeRead(request, env) {
  const pin = request.headers.get('X-Office-Pin');
  const gate = await pinGate(request, env, pin);
  if (gate) return gate;
  if (request.method !== 'POST') return new Response('method', { status: 405 });
  if (!env.OFFICE_KV) return json({ ok: false, error: 'OFFICE_KV not bound' }, 503);
  let d;
  try { d = await request.json(); } catch (e) { return json({ ok: false, error: 'bad json' }, 400); }
  const t = Math.min(Date.now(), Math.max(0, Number(d && d.t) || 0));
  await env.OFFICE_KV.put('read:' + pinRole(env, pin), String(t));
  return json({ ok: true, read: t });
}

// ---------------------------------------------------------------- AQSA NEXUS

// أوامر المكتبة اللي يكدر الموقع يدزها (put يحتاج ملف من الجلسة، فيبقى لـ Claude)
const SITE_OPS = PC_OPS.filter(op => op !== 'put');

/** أوامر اللابتوب من NEXUS: نفس مكتبة Claude، لحارث بس. */
async function officePc(request, env, url) {
  const pin = request.headers.get('X-Office-Pin');
  // نتيجة مهمة (job-...) يقراها المالك بجلسته بدون رمز؛ باقي الأوامر تبقى بالرمز.
  const viaSite = request.method === 'GET' && /^job-[0-9a-f-]{36}$/.test(url.searchParams.get('id') || '') && await siteOwner(request, env);
  if (!viaSite) {
    const gate = await pinGate(request, env, pin);
    if (gate) return gate;
    const denied = laptopDenied(env, pin);
    if (denied) return denied;
  }
  if (!env.OFFICE_KV) return json({ ok: false, error: 'OFFICE_KV not bound' }, 503);
  if (request.method === 'GET') {
    const id = url.searchParams.get('id') || '';
    if (/^job-[0-9a-f-]{36}$/.test(id)) return json(await laptopJobView(env, id));
    if (!/^p[a-z0-9]+$/.test(id)) return json({ ok: false, error: 'bad id' }, 400);
    const r = await env.OFFICE_KV.get('pr:' + id);
    if (!r) return json({ ok: true, pending: true });
    return new Response(r, { headers: { 'Content-Type': 'application/json; charset=utf-8' } });
  }
  if (request.method !== 'POST') return new Response('method', { status: 405 });
  let data;
  try { data = await request.json(); } catch (e) { return json({ ok: false, error: 'bad json' }, 400); }
  if (data && data.target === 'factory') {
    const out = await factoryEnqueue(env, data.op, data.args, 'site', 'سُهيل');
    return json(out, out.ok ? 200 : 400);
  }
  if (!data || (SITE_OPS.indexOf(data.op) < 0 && !APPROVE_OPS[data.op])) return json({ ok: false, error: 'unknown op' }, 400);
  const args = data.args && typeof data.args === 'object' ? data.args : {};
  const out = await pcEnqueue(env, data.op, args, 'NEXUS');
  if (out.ok) await addFeed(env, 'cmd', '✣ NEXUS: ' + data.op + (args.path ? ' ' + String(args.path).slice(-80) : ''));
  return json(out, out.ok ? 200 : 400);
}

const AI_MAX = 60;
const AI_TO = ['claude', 'codex', 'chatgpt'];
const AI_STATUS = ['new', 'working', 'done', 'cancel'];
const WHO_NAME = { claude: 'Claude', codex: 'Codex', chatgpt: 'ChatGPT' };

async function aiJobs(env) { return JSON.parse((await env.OFFICE_KV.get('ai:jobs')) || '[]'); }
async function aiSave(env, jobs) { await env.OFFICE_KV.put('ai:jobs', JSON.stringify(jobs.slice(0, AI_MAX))); }

/** طابور المهام من الموقع (حارث بس). */
async function officeAi(request, env) {
  const pin = request.headers.get('X-Office-Pin');
  const gate = await pinGate(request, env, pin);
  if (gate) return gate;
  const denied = laptopDenied(env, pin);
  if (denied) return denied;
  if (!env.OFFICE_KV) return json({ ok: false, error: 'OFFICE_KV not bound' }, 503);
  return aiRoute(request, env, 'site');
}

/**
 * GET: المهام. POST {action}:
 *   create {to, title, body, ref?}   (الموقع)
 *   take {id}                        Claude بدا بيها (working)
 *   result {id, result, status?}     الجواب (Claude بنفسه، أو الموقع يلصق جواب ChatGPT)
 *   status {id, status}              إلغاء أو إرجاع
 */
async function aiRoute(request, env, who) {
  if (!who) return new Response('forbidden', { status: 403 });
  const agent = who === 'Claude' || who === 'Codex';
  const jobs = await aiJobs(env);
  if (request.method === 'GET') return json({ ok: true, now: Date.now(), jobs });
  if (request.method !== 'POST') return new Response('method', { status: 405 });
  let d;
  try { d = await request.json(); } catch (e) { return json({ ok: false, error: 'bad json' }, 400); }
  const now = Date.now();
  if (d.action === 'create') {
    if (AI_TO.indexOf(d.to) < 0) return json({ ok: false, error: 'bad to' }, 400);
    const title = String(d.title || '').trim().slice(0, 200);
    if (!title) return json({ ok: false, error: 'no title' }, 400);
    const job = { id: 'a' + now.toString(36) + Math.random().toString(36).slice(2, 5), to: d.to, title,
      body: String(d.body || '').slice(0, 6000), ref: d.ref && typeof d.ref === 'object' ? JSON.parse(JSON.stringify(d.ref).slice(0, 2000)) : null,
      purpose: d.purpose === 'tender_analysis' && /^[\w-]{1,64}$/.test(String(d.ref?.tender || ''))
        ? 'tender_analysis' : 'general',
      status: 'new', result: '', by: who, at: now, upd: now };
    jobs.unshift(job);
    await aiSave(env, jobs);
    await addFeed(env, 'cmd', '✣ مهمة لـ ' + WHO_NAME[d.to] + ': ' + title);
    return json({ ok: true, job });
  }
  const job = jobs.find(j => j.id === d.id);
  if (!job) return json({ ok: false, error: 'no job' }, 404);
  if (d.action === 'take') {
    job.status = 'working';
    if (agent) job.taker = who.toLowerCase();
  } else if (d.action === 'result') {
    job.result = String(d.result || '').slice(0, 20000);
    job.status = AI_STATUS.indexOf(d.status) >= 0 ? d.status : 'done';
    job.from = agent ? who.toLowerCase() : job.to;
    await addFeed(env, 'ai', '✣ ' + (agent ? who : (WHO_NAME[job.to] || 'المساعد')) + ' خلّص: ' + job.title);
    if (agent && env.TG_TOKEN && env.OWNER_ID) {
      await tellOwner(env, '✣ ' + who + ' خلّص مهمة NEXUS:\n' + job.title + '\n\n' + job.result.slice(0, 1500) + (job.result.length > 1500 ? '\n…الباقي بالموقع' : ''));
    }
  } else if (d.action === 'status' && AI_STATUS.indexOf(d.status) >= 0) {
    job.status = d.status;
  } else {
    return json({ ok: false, error: 'bad action' }, 400);
  }
  job.upd = now;
  await aiSave(env, jobs);
  return json({ ok: true, job });
}

// ------------------------------------------------------------- Read-only MCP bridge
// Disabled by default. A distinct MCP_READ_TOKEN secret enables search/status tools.
// There are deliberately NO write or laptop tools here; writes require owner approval
// through the existing Nexus interface / Telegram workflow.
const MCP_PROTOCOL = '2025-11-25';
const MCP_TOOLS = [
  { name: 'nexus_status', description: 'Check Nexus data connectors and last laptop heartbeat (no credentials or private activity text).',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false } },
  { name: 'nexus_tenders_search', description: 'Search cached public ITP tender metadata; filters by keyword and governorate. No file downloads.',
    inputSchema: { type: 'object', properties: {
      query: { type: 'string', description: 'Keyword in title, issuer or tender number', maxLength: 100 },
      governorate: { type: 'string', description: 'Optional governorate filter', maxLength: 60 },
      limit: { type: 'integer', minimum: 1, maximum: 25 }
    }, additionalProperties: false } },
  { name: 'nexus_ai_task_statuses', description: 'Read AI collaboration task identifiers, titles and statuses without their potentially sensitive bodies or results.',
    inputSchema: { type: 'object', properties: { limit: { type: 'integer', minimum: 1, maximum: 30 } }, additionalProperties: false } }
];
// R0 is a separately gated, read-only probe; an MCP tool call is not proof of mobile compatibility.
const SUHAIL_R0_TOOL = {
  name: 'suhail_health',
  description: 'Staging-only connectivity probe for Suhail. No customer data, tender access, actions, or device commands.',
  inputSchema: { type: 'object', properties: {}, additionalProperties: false }
};
// The Claude R0 probe must never grant access to the existing MCP data tools.
const mcpToolsFor = r0Only => r0Only ? [SUHAIL_R0_TOOL] : MCP_TOOLS;
function rpcErr(id, code, message) { return json({ jsonrpc: '2.0', id, error: { code, message } }, 200); }
function rpcResult(id, result) { return json({ jsonrpc: '2.0', id, result }); }
function mcpOutput(value) {
  return { content: [{ type: 'text', text: JSON.stringify(value, null, 2) }] };
}
async function nexusMcp(request, env, url, {r0Only=false}={}) {
  const requiredToken = r0Only
    ? (env.SUHAIL_CLAUDE_R0_ENABLED === '1' ? env.MCP_R0_TOKEN : null)
    : env.MCP_READ_TOKEN;
  if (!requiredToken || (r0Only && (typeof requiredToken !== 'string' ||
      requiredToken.length < 32 || /^(?:test|demo|password|secret|changeme|12345)/i.test(requiredToken))))
    return json({ error: 'MCP not configured' }, 503);
  const token = request.headers.get('Authorization') || '';
  if (token !== 'Bearer ' + requiredToken) return new Response('Unauthorized', {
    status: 401, headers: { 'WWW-Authenticate': 'Bearer realm="Aqsa Nexus MCP"', 'Cache-Control': 'no-store' }
  });
  // JSON-RPC is server-to-server; browser origins need explicit allow-list.
  const origin = request.headers.get('Origin');
  const allowedOrigins = r0Only ? env.MCP_R0_ALLOWED_ORIGINS : env.MCP_ALLOWED_ORIGINS;
  const allowed = String(allowedOrigins || '').split(',').map(x => x.trim()).filter(Boolean);
  if (origin && origin !== url.origin && !allowed.includes(origin)) return new Response('Origin not allowed', { status: 403 });
  if (request.method !== 'POST') return new Response('Use POST', { status: 405, headers: { Allow: 'POST' } });
  if ((Number(request.headers.get('Content-Length')) || 0) > 16384) return new Response('Request too large', { status: 413 });
  const raw = await request.text();
  if (raw.length > 16384) return new Response('Request too large', { status: 413 });
  let req;
  try { req = JSON.parse(raw); } catch { return rpcErr(null, -32700, 'Parse error'); }
  if (!req || typeof req !== 'object' || Array.isArray(req) || req.jsonrpc !== '2.0' ||
      typeof req.method !== 'string') return rpcErr(req?.id ?? null, -32600, 'Invalid request');
  const id = Object.prototype.hasOwnProperty.call(req, 'id') ? req.id : null;
  if (id === null && req.method.startsWith('notifications/')) return new Response(null, { status: 202 });
  if (id === null) return rpcErr(null, -32600, 'id required');
  if (req.method === 'initialize') return rpcResult(id, {
    protocolVersion: MCP_PROTOCOL,
    capabilities: { tools: { listChanged: false } },
    serverInfo: { name: 'aqsa-nexus-readonly', version: '2.0.0' }
  });
  if (req.method === 'ping') return rpcResult(id, {});
  if (req.method === 'tools/list') return rpcResult(id, { tools: mcpToolsFor(r0Only) });
  if (req.method !== 'tools/call') return rpcErr(id, -32601, 'Method not found');
  const name = req.params?.name;
  const arg = req.params?.arguments || {};
  if (!mcpToolsFor(r0Only).some(x => x.name === name) || !arg || Array.isArray(arg) || typeof arg !== 'object')
    return rpcErr(id, -32602, 'Unknown tool or invalid arguments');
  if (name === 'suhail_health') {
    if (Object.keys(arg).length) return rpcErr(id, -32602, 'suhail_health accepts no arguments');
    return rpcResult(id, mcpOutput({
      service: 'suhail',
      probe: 'R0',
      mcp_endpoint_reachable: true,
      mobile_claude_verified: false,
      tender_study_enabled: false,
      official_actions_enabled: false
    }));
  }
  if (!env.OFFICE_KV) return rpcResult(id, { isError: true, ...mcpOutput({ error: 'KV unavailable' }) });
  if (name === 'nexus_status') {
    const seen = Number((await env.OFFICE_KV.get('seen')) || 0);
    return rpcResult(id, mcpOutput({
      worker: 'online', kv: true, apps_script_configured: !!(env.GAS_URL && env.API_KEY),
      laptop_online: !!seen && Date.now() - seen < 10 * 60000,
      last_laptop_heartbeat: seen ? new Date(seen).toISOString() : null
    }));
  }
  if (name === 'nexus_tenders_search') {
    const q = String(arg.query || '').trim().toLocaleLowerCase('ar').slice(0, 100);
    const g = String(arg.governorate || '').trim().slice(0, 60);
    const limit = Math.min(25, Math.max(1, Number.isInteger(arg.limit) ? arg.limit : 10));
    const cached = JSON.parse((await env.OFFICE_KV.get('itp')) || '{"at":0,"items":[]}');
    const items = (Array.isArray(cached.items) ? cached.items : [])
      .filter(t => (!g || t.gov === g) && (!q || [t.title,t.entity,t.number,t.gov].some(v=>String(v||'').toLocaleLowerCase('ar').includes(q))))
      .slice(0, limit)
      .map(t => ({ id:t.id,title:t.title,issuer:t.entity,governorate:t.gov,number:t.number,closing:t.close }));
    return rpcResult(id, mcpOutput({ cached_at: cached.at || null, count: items.length, items }));
  }
  if (name === 'nexus_ai_task_statuses') {
    const limit = Math.min(30, Math.max(1, Number.isInteger(arg.limit) ? arg.limit : 10));
    const jobs = JSON.parse((await env.OFFICE_KV.get('ai:jobs')) || '[]');
    return rpcResult(id, mcpOutput({ items: (Array.isArray(jobs) ? jobs : []).slice(0,limit).map(j=>({
      id:j.id, title:j.title, assistant:j.to, status:j.status, updated:j.upd
    })) }));
  }
  return rpcErr(id, -32601, 'Tool not implemented');
}

/** النشرة الصباحية بالتطبيق (بطاقة بالجرس بس؛ رسالة التلغرام تبقى من Apps Script أو من البوت بالوسيط). مرة باليوم 7:50–8:20 بغداد. */
async function inAppMorningBrief(env) {
  const kv = env.OFFICE_KV;
  const bg = new Date(Date.now() + 3 * 3600 * 1000);
  const mins = bg.getUTCHours() * 60 + bg.getUTCMinutes();
  if (mins < 7 * 60 + 50 || mins > 8 * 60 + 20) return;
  const day = bg.toISOString().slice(0, 10);
  if (await kv.get('appn:brief_day') === day) return;
  await kv.put('appn:brief_day', day, { expirationTtl: 3 * DAY });
  const raw = JSON.parse((await kv.get('itp')) || 'null');
  const decs = JSON.parse((await kv.get('dec:list')) || '[]');
  const skip = new Set(decs.filter(d => d && d.decision === 'skip').map(d => String(d.tender)));
  const items = (raw && raw.items || []).filter(t => ITP_GOVS.indexOf(t.gov) >= 0 && !skip.has(String(t.id)));
  const green = env.ITP_RATING_ENABLED === '1' ? items.filter(t => t.rating && t.rating.color === 'green') : items;
  const today = Date.parse(day + 'T00:00:00Z');
  const closing = green.filter(t => { const d = Date.parse(String(t.close || '').slice(0, 10) + 'T00:00:00Z'); return d >= today && d - today <= 3 * 86400000; }).length;
  await notifyEvent(env, { kind: 'daily_brief', audience: 'manager', key: 'brief:' + day, title: 'نشرة الصباح',
    body: (env.ITP_RATING_ENABLED === '1' ? 'مناقصات تناسبنا مفتوحة: ' : 'مناقصات مفتوحة بالمنصة: ') + green.length + ' · تغلق خلال 3 أيام: ' + closing, link: '#/tenders' });
}
