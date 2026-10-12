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
 *   GET  /screen         شاشة المناقصات للمدير: صفحة وحدها خفيفة (bot/cloudflare/screen.html)، تمشي وتتحدّث وحدها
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
const OFFICE_HTML = '/*OFFICE_HTML*/';
const SCREEN_HTML = '/*SCREEN_HTML*/';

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
    // شاشة المناقصات للمدير: صفحة وحدها خفيفة، تاخذ بياناتها من /office/data?what=itp
    if (url.pathname === '/screen' || url.pathname === '/screen/') {
      return new Response(SCREEN_HTML, {
        headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' }
      });
    }
    if (url.pathname === '/office/cmd') return officeCommand(request, env);
    if (url.pathname === '/office/api') return officeApi(request, env);
    if (url.pathname === '/office/upload') return officeUpload(request, env);
    if (url.pathname === '/office/part') return officePart(request, env, url);
    if (url.pathname === '/office/commit') return officeCommit(request, env);
    if (url.pathname === '/office/data') return officeData(request, env, url);
    if (url.pathname === '/office/archive') return officeArchive(request, env, url);
    if (url.pathname === '/office/archive/file') return officeArchiveFile(request, env, url);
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

const KIRKUK_WORDS = GOV_INDEX.filter(([, g]) => g === 'كركوك').map(([w]) => w);

function govOf(x) {
  const chain = [];
  for (let o = x.organization; o; o = o.parentOrganization) chain.push(o.name);
  const fields = [x.title, x.documentPurchasePlace, chain.join(' / ')];
  // أي ذكر لكركوك (بالعنوان، مكان الوثائق، أو الجهة وجهاتها الأعلى) = كركوك، حتى لو مكان ثاني انذكر أول
  // (مثل «شركة الحفر العراقية - كركوك» ووثائقها بالبصرة)
  const all = normAr(fields.join(' | '));
  if (KIRKUK_WORDS.some(w => all.indexOf(w) >= 0)) return 'كركوك';
  for (const f of fields) { const g = firstGov(f); if (g) return g; }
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

// ------------------------------------------------- خزانة الأرشيف بالموقع (Drive عن طريق البوت)
// المجلدات والملفات تجي من Apps Script (نفس صلاحية البوت على الأرشيف بس)، وتنحفظ بالكاش حتى ما يتكرر الطلب.

async function gasCall(env, payload) {
  const res = await fetch(env.GAS_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(Object.assign({ api_key: env.API_KEY }, payload)) });
  const body = JSON.parse(await res.text());
  if (!body || !body.ok) throw new Error(String((body && body.error) || 'apps script error'));
  return body;
}

async function archiveGate(request, env) {
  const gate = await pinGate(request, env, request.headers.get('X-Office-Pin'));
  if (gate) return gate;
  if (pinRole(env, request.headers.get('X-Office-Pin')) !== 'owner') return json({ ok: false, error: 'owner only' }, 403);
  if (!env.API_KEY || !env.GAS_URL) return json({ ok: false, error: 'API_KEY not set' }, 503);
  return null;
}

async function officeArchive(request, env, url) {
  const gate = await archiveGate(request, env); if (gate) return gate;
  const folder = String(url.searchParams.get('folder') || '').replace(/[^\w-]/g, '');
  const cacheKey = new Request('https://office.cache/archive/' + (folder || 'root'));
  if (url.searchParams.get('fresh') !== '1') { const hit = await caches.default.match(cacheKey); if (hit) return hit; }
  let body;
  try { body = await gasCall(env, { action: 'archive_ls', folder }); }
  catch (e) { return json({ ok: false, error: String(e.message || e) }, 502); }
  const out = json({ ok: true, at: Date.now(), folder: body.folder, path: body.path, folders: body.folders, files: body.files });
  out.headers.set('Cache-Control', 'max-age=300');
  await caches.default.put(cacheKey, out.clone());
  return out;
}

async function officeArchiveFile(request, env, url) {
  const gate = await archiveGate(request, env); if (gate) return gate;
  const id = String(url.searchParams.get('id') || '').replace(/[^\w-]/g, '');
  if (!id) return json({ ok: false, error: 'id' }, 400);
  const cacheKey = new Request('https://office.cache/archive-file/' + id);
  const hit = await caches.default.match(cacheKey);
  if (hit) return hit;
  let body;
  try { body = await gasCall(env, { action: 'archive_get', id }); }
  catch (e) { return json({ ok: false, error: String(e.message || e) }, 502); }
  if (!body.b64) return json({ ok: false, error: 'too big', url: body.url, name: body.name }, 413);
  const bin = Uint8Array.from(atob(body.b64), c => c.charCodeAt(0));
  const out = new Response(bin, { headers: { 'Content-Type': body.mime || 'application/octet-stream',
    'X-Preview': body.preview ? '1' : '0', 'X-Drive-Url': body.url || '', 'X-Name': encodeURIComponent(body.name || ''),
    'Cache-Control': 'max-age=3600' } });
  await caches.default.put(cacheKey, out.clone());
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
