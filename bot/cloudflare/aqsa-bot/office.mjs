// المكتب (نفس Office.gs) لحارث بس. الأوامر تروح مهام D1 موقّعة عبر deps.laptopPush (نفس /office/push بالوسيط).
import { esc, btn, rows, bytesToB64 } from './util.mjs';

const OFFICE_BUTTONS = { print: '🖨️ صفحة تجربة', text: '✍️ رسالة على الشاشة', lock: '🔒 اقفل الشاشة', sleep: '🌙 نوّم', restart: '🔄 إعادة تشغيل', shutdown: '⏻ طفّي' };
const PRINT_MAX_BYTES = 15 * 1024 * 1024;

function laptopLine(st) {
  if (!st.ok) return '⚠️ ما كدرت أوصل للوسيط: ' + esc(st.error);
  if (!st.seen) return '⚪ اللابتوب ما اتصل بعد (البرنامج مو منصّب؟)';
  const mins = Math.round((st.now - st.seen) / 60000);
  if (mins <= 6) return '🟢 اللابتوب شغّال ومتصل';
  const d = new Date(st.seen + 3 * 3600 * 1000).toISOString();
  return '🔴 اللابتوب مطفي أو نايم (آخر اتصال ' + d.slice(0, 10) + ' ' + d.slice(11, 16) + ')\nالأوامر تنتظر وتتنفذ أول ما يشتغل.';
}

async function laptopStatus(b) {
  try {
    const seen = b.deps.laptopSeen ? await b.deps.laptopSeen(b.env) : Number((await b.env.OFFICE_KV.get('seen')) || 0);
    return { ok: true, seen: Number(seen || 0), now: Date.now() };
  } catch (e) { return { ok: false, error: e.message }; }
}

export async function showOffice(b, user) {
  if (!b.isOwner(user.id)) return b.showMenu(user.chatId, '⛔ المكتب لحارث بس.');
  const st = await laptopStatus(b);
  const kb = [[btn('📦 مناقصة جديدة', 'off:tender'), btn('📄 نموذج الطلب', 'off:form')],
    [btn('📄 اطبع ملف', 'off:file'), btn('⏰ المستمسكات', 'off:docs')], [btn('💻 حالة اللابتوب', 'off:status')]]
    .concat(rows(Object.keys(OFFICE_BUTTONS).map(k => btn(OFFICE_BUTTONS[k], 'off:' + k)), 2));
  kb.push([btn('🔄 تحديث', 'menu:office'), btn('🏠 القائمة', 'off:home')]);
  return b.tg.send(user.chatId, '🖥️ <b>المكتب</b>\n' + laptopLine(st) +
    '\n\n• مناقصة: خذ «نموذج الطلب»، عبّيه، ودزه بـ«مناقصة جديدة». الحزمة تجهز بالأرشيف خلال دقايق.' +
    '\n• اطبع أي ملف: دوس «اطبع ملف» ودزه، أو دوس 🖨️ تحت أي ملف بالأرشيف.\n• الطلبات الجاهزة تنطبع لمّا توافق عليها.', kb);
}

export async function handleOfficeButton(b, user, action) {
  if (!b.isOwner(user.id)) return b.tg.send(user.chatId, '⛔ المكتب لحارث بس.');
  if (action === 'home') { await b.kv.clearState(user.chatId); return b.showMenu(user.chatId, 'شنو تحتاج؟'); }
  if (action === 'file') {
    await b.kv.setState(user.chatId, { flow: 'print', step: 0, data: {}, files: [] });
    return b.tg.send(user.chatId, '📄 دزلي الملف (PDF أو Word أو صورة) وينطبع بالمكتب.\nتكدر تدز أكثر من ملف. من تخلص دوس /start', [[btn('❌ إلغاء', 'off:home')]]);
  }
  if (action === 'tender') {
    await b.kv.setState(user.chatId, { flow: 'tender', step: 0, data: {}, files: [] });
    return b.tg.send(user.chatId, '📦 دزلي «طلب مناقصة.xlsx» معبّى (الشركة، الجهة، رقم الدعوة، والمواد بالأسعار).\n' +
      'المصنع باللابتوب يبني الحزمة كاملة ويحطها بالأرشيف ويدزلك الخلاصة.', [[btn('📄 نموذج الطلب', 'off:form'), btn('❌ إلغاء', 'off:home')]]);
  }
  if (action === 'form') return sendJobForm(b, user);
  if (action === 'docs') return pushOffice(b, user, { cmd: 'docs' }, '⏰ فحص المستمسكات');
  if (action === 'status') return pushOffice(b, user, { cmd: 'status' }, '💻 حالة اللابتوب');
  if (action === 'text') {
    await b.kv.setState(user.chatId, { flow: 'screen', step: 0, data: {}, files: [] });
    return b.tg.send(user.chatId, '✍️ اكتب الرسالة اللي تطلع على شاشة اللابتوب:', [[btn('❌ إلغاء', 'off:home')]]);
  }
  if (action === 'shutdown' || action === 'restart') {
    return b.tg.send(user.chatId, action === 'shutdown' ? '⏻ أكيد تطفي اللابتوب؟\nبعدها ما يشتغل إلا بزر التشغيل. «نوّم» أحسن.' : '🔄 أكيد تعيد تشغيل اللابتوب؟',
      [[btn('نعم', 'off:' + action + '!'), btn('لا', 'menu:office')]]);
  }
  const cmd = action.replace(/!$/, '');
  if (!OFFICE_BUTTONS[cmd]) return;
  return pushOffice(b, user, { cmd }, OFFICE_BUTTONS[cmd]);
}

/** يدز أمر للابتوب (مهمة D1) ويبلّغ إنه انرسل. quiet = بدون رسالة (موافقة المدير تدز رسالة وحدة بالمجموع). */
async function pushOffice(b, user, payload, label, quiet) {
  payload.chat = String(user.chatId);
  let res;
  try { res = b.deps.laptopPush ? await b.deps.laptopPush(b.env, payload) : { ok: false, error: 'الوسيط ما يكدر يوصل للابتوب' }; }
  catch (e) { res = { ok: false, error: e.message }; }
  if (!res.ok) {
    if (!quiet) await b.tg.send(user.chatId, '⚠️ ما انرسل «' + esc(label) + '»: ' + esc(res.error));
    return res;
  }
  if (!quiet) {
    const online = res.seen && res.now - res.seen <= 6 * 60000;
    await b.tg.send(user.chatId, '📤 انرسل للابتوب: ' + esc(label) + (online ? '\nتوصلك النتيجة خلال ثواني.' : '\n🔴 اللابتوب مطفي أو نايم، ينفّذه أول ما يشتغل.'));
    if (!b.isOwner(user.id)) await b.watchLog(user, '🖥️ ' + esc(label));
  }
  return res;
}

async function printFile(b, user, file, quiet) {
  const name = file.name || 'ملف';
  if (!file.bytes || file.bytes.length > PRINT_MAX_BYTES) {
    if (!quiet) await b.tg.send(user.chatId, '⚠️ ' + esc(name) + ' أكبر من 15 ميغا، ما يندز للطباعة من البوت.');
    return { ok: false, error: name + ' أكبر من 15 ميغا' };
  }
  return pushOffice(b, user, { cmd: 'printfile', name, b64: bytesToB64(file.bytes) }, '🖨️ ' + name, quiet);
}

/** زر 🖨️ تحت ملف بالأرشيف أو النتائج (pf:<id>). */
export async function printArchiveFile(b, user, fileId) {
  if (!b.isOwner(user.id)) return b.tg.send(user.chatId, '⛔ الطباعة من الأرشيف لحارث بس.');
  let file;
  try { file = await b.drive.get(fileId, { scope: 'any', pdf: true, max: PRINT_MAX_BYTES }); }
  catch (e) { return b.tg.send(user.chatId, /archive|الأرشيف/.test(e.message) ? '⛔ هذا الملف مو بالأرشيف.' : 'الملف مو موجود.'); }
  if (file.tooBig) return b.tg.send(user.chatId, '⚠️ ' + esc(file.name) + ' أكبر من 15 ميغا، ما يندز للطباعة من البوت.');
  return printFile(b, user, file);
}

export async function handleOfficeInput(b, user, state, msg) {
  if (!b.isOwner(user.id)) { await b.kv.clearState(user.chatId); return; }
  const text = (msg.text || '').trim();
  if (state.flow === 'screen') {
    if (!text) return b.tg.send(user.chatId, 'اكتب الرسالة نص، أو دوس إلغاء.');
    await b.kv.clearState(user.chatId);
    return pushOffice(b, user, { cmd: 'text', text: text.slice(0, 300) }, '✍️ ' + text.slice(0, 60));
  }
  if (state.flow === 'tender') {
    const doc = msg.document;
    if (!doc || !/\.(xlsx|json)$/i.test(doc.file_name || '')) return b.tg.send(user.chatId, '📦 دز ملف الطلب (xlsx)، أو دوس إلغاء.', [[btn('❌ إلغاء', 'off:home')]]);
    await b.kv.clearState(user.chatId);
    const got = await b.tg.download(doc.file_id, doc.file_name);
    return pushOffice(b, user, { cmd: 'tender', name: doc.file_name, b64: bytesToB64(got.bytes) }, '📦 مناقصة: ' + doc.file_name);
  }
  const ref = msg.document ? { id: msg.document.file_id, name: msg.document.file_name } :
    msg.photo ? { id: msg.photo[msg.photo.length - 1].file_id, name: 'صورة_' + Date.now() + '.jpg' } : null;
  if (!ref) return b.tg.send(user.chatId, '📄 دز ملف أو صورة حتى ينطبع، أو /start للقائمة.');
  return printFile(b, user, await b.tg.download(ref.id, ref.name));
}

/**
 * ملفات نتائج الطلب للابتوب (موافقة المدير). PDF أول، وإذا ماكو PDF فالكل.
 * تغيير صغير عن القديم (الجرد §7.2): ما تطلع رسالة «📤 انرسل» لكل ملف؛ المدير ياخذ رسالة وحدة بالمجموع.
 */
export async function printRequestOnLaptop(b, user, req) {
  const all = await b.store.files(req.id, 'result');
  const pdfs = all.filter(f => f.mime === 'application/pdf' || /\.pdf$/i.test(f.name));
  const files = pdfs.length ? pdfs : all;
  if (!files.length) return { ok: false, error: 'ماكو ملفات بمجلد النتائج' };
  let count = 0, error = '';
  for (const f of files) {
    let file;
    try { file = await b.drive.get(f.id, { scope: 'any', pdf: true, max: PRINT_MAX_BYTES }); }
    catch (e) { error = e.message; continue; }
    if (file.tooBig) { error = file.name + ' أكبر من 15 ميغا'; continue; }
    const res = await printFile(b, user, file, true);
    if (res.ok) count++; else error = res.error;
  }
  return count ? { ok: true, count } : { ok: false, error: error || 'ما انرسل شي للطابعة' };
}

async function sendJobForm(b, user) {
  try {
    const file = await b.drive.byName('طلب مناقصة.xlsx', 45 * 1024 * 1024);
    if (file && file.bytes) {
      const res = await b.tg.sendDocument(user.chatId, file, '📄 نموذج طلب مناقصة: عبّي ورقة «البيانات» وورقة «المواد»، ودزه بـ«📦 مناقصة جديدة».');
      if (res.ok) return;
    }
  } catch (e) { /* ينزل للرسالة */ }
  return b.tg.send(user.chatId, '⚠️ ما لكيت «طلب مناقصة.xlsx» بالدرايف. ينسوّى لمّا ينتصب برنامج اللابتوب (مجلد «مصنع المناقصات»).');
}
