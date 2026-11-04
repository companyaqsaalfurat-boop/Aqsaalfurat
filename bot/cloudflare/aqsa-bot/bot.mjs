// البوت بالوسيط (بطاقة D): نفس Bot.gs بالضبط، بس الطلبات بـ D1 والحالة بـ KV والدرايف بالباب.
import { esc, btn, rows } from './util.mjs';
import { telegram } from './telegram.mjs';
import { driveGate } from './drive.mjs';
import { requestStore, kvStore, STATUS } from './store.mjs';
import { ARCHIVE_FOLDER_ID, runSearch, browseFolder, sendFoundFile } from './search.mjs';
import { tenderQuery, showTenderQuery, showTenders, handleItpButton, handleTenderButton } from './tenders.mjs';
import { showOffice, handleOfficeButton, handleOfficeInput, printArchiveFile, printRequestOnLaptop } from './office.mjs';
import { handleOwnerCommand, showAdmin } from './admin.mjs';

export const COMPANIES = ['أقصى الفرات', 'أنباء سبأ', 'قوس البرج', 'الحارث', 'شمس الهمام', 'تاج السراي', 'آفاق المدينة', 'نور الدعاء', 'كرم الخليل', 'عبير الفرات'];
export const APOLOGY_REASONS = ['ارتفاع أسعار المواد وسعر الصرف', 'عدم توفر المادة بالسوق المحلي', 'التزامات الشركة بأعمال أخرى', 'سبب آخر (أكتبه)'];
export const ENTITIES = ['كهرباء الوسط', 'غاز الشمال', 'نفط الشمال', 'مصفى الشمال', 'أخرى (أكتبها)'];
const FLOWS = { ask: ['what', 'files'], search: ['query'], apology: ['company', 'number', 'entity', 'reason', 'notes', 'confirm'], receipt: ['photo', 'amount', 'description'] };
export const FLOW_NAMES = { ask: 'طلب', apology: 'اعتذار', receipt: 'وصل' };
const FILES_KB = [[btn('📨 أرسل الطلب', 'files:done')], [btn('❌ إلغاء', 'confirm:cancel')]];

/** b = كل اللي يحتاجه البوت بتحديث واحد. deps من worker.js: itp(env)، laptopPush(env,payload)، laptopSeen(env). */
export async function createBot(env, deps) {
  const b = { env, deps: deps || {}, tg: telegram(env), drive: driveGate(env), store: requestStore(env), kv: kvStore(env) };
  b.cfg = await b.kv.cfg();
  const owner = String(env.OWNER_ID || '');
  b.isOwner = id => !!owner && String(id) === owner;
  b.watchIds = () => { const ids = b.cfg.watch.slice(); if (owner && ids.indexOf(owner) < 0) ids.unshift(owner); return ids; };
  b.isManager = id => String(id) === b.cfg.manager || b.isOwner(id);
  b.canSeeAll = id => b.watchIds().indexOf(String(id)) >= 0 || String(id) === b.cfg.manager;
  b.isPlainManager = id => !!b.cfg.manager && String(id) === b.cfg.manager && !b.isOwner(id);
  b.showMenu = (chatId, text) => showMenu(b, chatId, text);
  b.watchLog = (user, text) => watchLog(b, user, text);
  b.startFlow = (user, flow, prefill, quiet) => startFlow(b, user, flow, prefill, quiet);
  b.submit = (user, state) => submit(b, user, state);
  return b;
}

// ---------------------------------------------------------------- الدخول

export async function handleUpdate(b, u) {
  const msg = u.message;
  const cb = u.callback_query;
  const from = msg ? msg.from : cb ? cb.from : null;
  if (!from) return;
  const chatId = String(msg ? msg.chat.id : cb.message.chat.id);
  const userId = String(from.id);
  try {
    if (msg && msg.text === '/myid') return await b.tg.send(chatId, 'معرّفك بالتلغرام: <code>' + userId + '</code>');
    if (b.cfg.allowed.indexOf(userId) < 0 && !b.canSeeAll(userId)) {
      return await b.tg.send(chatId, '⛔ هذا البوت خاص بشركة أقصى الفرات.\nمعرّفك: <code>' + userId + '</code>\nدزّه للمسؤول حتى يضيفك.');
    }
    const user = { id: userId, chatId, name: [from.first_name, from.last_name].filter(Boolean).join(' ') };
    if (msg && b.isOwner(userId) && await handleOwnerCommand(b, user, (msg.text || '').trim())) return;
    if (cb) {
      await b.tg.answer(cb.id);
      return await handleCallback(b, user, cb.data || '', cb.message);
    }
    if (msg.text === '/start' || msg.text === '/menu' || msg.text === 'القائمة') {
      await b.kv.clearState(chatId);
      return await b.showMenu(chatId, 'أهلاً ' + esc(from.first_name || '') + ' 👋\nشنو تحتاج؟');
    }
    if (msg.text === '/cancel') {
      await b.kv.clearState(chatId);
      return await b.showMenu(chatId, 'انلغى. شنو تحتاج؟');
    }
    const state = await b.kv.getState(chatId);
    if (!state) return await handleLoose(b, user, msg);
    if (state.flow === 'search' && (msg.text || '').trim()) await b.watchLog(user, '🔍 بحث: ' + esc(msg.text.trim()));
    return await handleInput(b, user, state, msg);
  } catch (err) {
    console.log('bot error', err && err.stack || err);
    await b.tg.send(chatId, '⚠️ صار خطأ: ' + esc(err && err.message || err) + '\nجرّب مرة ثانية أو اكتب /start');
  }
}

/** رسالة بدون خطوة: ملف يبدي طلب، «مناقصات كركوك» من المنصة، المدير بحث مباشر، والباقي يسأل. */
async function handleLoose(b, user, msg) {
  const text = (msg.text || '').trim();
  if (msg.document || msg.photo) {
    await startFlow(b, user, 'ask', {}, true);
    return handleInput(b, user, await b.kv.getState(user.chatId), msg);
  }
  if (!text || text.charAt(0) === '/') return b.showMenu(user.chatId, 'اختار من القائمة 👇');
  const tq = tenderQuery(text);
  if (tq) { await b.kv.clearState(user.chatId); return showTenderQuery(b, user, tq, text); }
  if (b.isPlainManager(user.id)) {
    await b.watchLog(user, '🔍 بحث: ' + esc(text));
    await startFlow(b, user, 'search', {}, true);
    return runSearch(b, user, text);
  }
  await b.kv.setState(user.chatId, { flow: 'loose', step: 0, data: { text }, files: [] });
  return b.tg.send(user.chatId, '«' + esc(text.slice(0, 200)) + '»\nشنو أسوي بيها؟', [
    [btn('🙋 أرسلها طلب لـ Claude', 'loose:ask'), btn('🔍 دوّر بالأرشيف', 'loose:search')]
  ]);
}

function showMenu(b, chatId, text) {
  if (b.isPlainManager(chatId)) {
    return b.tg.send(chatId, text + '\n\n✍️ أو اكتبلي مباشرة، مثل:\n• دزلي مناقصات كركوك\n• دزلي ملف مناقصة 16', [
      [btn('📊 مناقصات اليوم', 'menu:tenders'), btn('🔍 دوّر بالأرشيف', 'menu:search')],
      [btn('📂 تصفح الأرشيف', 'menu:browse')]
    ]);
  }
  const kb = [
    [btn('🙋 اطلب شي', 'menu:ask'), btn('🔍 بحث بالأرشيف', 'menu:search')],
    [btn('📂 تصفح الأرشيف', 'menu:browse'), btn('📊 مناقصات اليوم', 'menu:tenders')],
    [btn('📝 اعتذار', 'menu:apology'), btn('🧾 تسجيل وصل', 'menu:receipt')],
    [btn('📋 طلباتي', 'menu:mine')]
  ];
  if (b.isOwner(chatId)) kb.unshift([btn('🖥️ المكتب (طباعة واللابتوب)', 'menu:office')]);
  if (b.isOwner(chatId)) kb.push([btn('📥 كل الطلبات', 'menu:all'), btn('👑 الإدارة', 'menu:admin')]);
  else if (b.canSeeAll(chatId)) kb.push([btn('📥 كل الطلبات', 'menu:all')]);
  return b.tg.send(chatId, text, kb);
}

/** سطر للمراقبين بكل شي يسويه الموظفين، إلا المراقب نفسه. */
async function watchLog(b, user, text) {
  for (const id of b.watchIds()) if (id !== user.id) await b.tg.send(id, '👁️ ' + esc(user.name) + ' — ' + text);
}

/** آخر 10 طلبات من الكل، ويه زر ملفات كل طلب. */
async function showAll(b, user) {
  if (!b.canSeeAll(user.id)) return b.showMenu(user.chatId, '⛔ هذا للمدير والمراقب بس.');
  const all = await b.store.latest(10);
  if (!all.length) return b.showMenu(user.chatId, 'ماكو طلبات بعد.');
  for (const r of all) {
    const what = r.type === FLOW_NAMES.ask ? String(r.notes || '') : [r.company, r.number, r.reason, r.notes].filter(Boolean).join(' · ');
    await b.tg.send(user.chatId, '<b>' + r.id + '</b> · ' + esc(r.requester) + ' · ' + esc(r.created) +
      '\n' + esc(r.type) + ': ' + esc(what.slice(0, 300)) +
      '\nالحالة: ' + esc(r.status) + (r.status_note ? ' — ' + esc(r.status_note) : ''),
      [[btn('📎 ملفاته', 'rq:files:' + r.id)]]);
  }
  return b.showMenu(user.chatId, '📥 آخر ' + all.length + ' طلبات.');
}

/** يدز ملفات الدرايف (بالرقم) لشخص. يرجّع عدد اللي انرسل. */
export async function sendDriveFiles(b, chatId, files, caption) {
  let n = 0;
  for (const f of files) {
    try {
      const file = f.bytes ? f : await b.drive.get(f.id, { scope: 'any', max: 45 * 1024 * 1024 });
      if (file.tooBig || !file.bytes) { await b.tg.send(chatId, '📄 ' + esc(file.name) + ' كبير، افتحه من هنا:\n' + esc(file.url)); n++; continue; }
      const res = await b.tg.sendDocument(chatId, file, caption);
      if (res.ok) n++;
    } catch (e) { console.log('send file', f.id, e && e.message); }
  }
  return n;
}

async function sendRequestFiles(b, user, id) {
  if (!b.canSeeAll(user.id)) return;
  const req = await mustFind(b, id);
  const a = await sendDriveFiles(b, user.chatId, await b.store.files(req.id, 'attachment'), id + ' · مرفقات');
  const r = await sendDriveFiles(b, user.chatId, await b.store.files(req.id, 'result'), id + ' · النتائج');
  if (!a && !r) await b.tg.send(user.chatId, 'الطلب ' + id + ' ما بيه ملفات.');
}

export async function mustFind(b, id) {
  const req = await b.store.find(id);
  if (!req) throw new Error('الطلب غير موجود: ' + id);
  return req;
}

// ---------------------------------------------------------------- الخطوات

async function startFlow(b, user, flow, prefill, quiet) {
  const state = { flow, step: 0, data: prefill || {}, files: [] };
  await b.kv.setState(user.chatId, state);
  if (!quiet) await ask(b, user, state);
}
const stepName = state => { const steps = FLOWS[state.flow]; return steps ? steps[state.step] : ''; };
async function next(b, user, state) {
  state.step++;
  await b.kv.setState(user.chatId, state);
  return ask(b, user, state);
}

function ask(b, user, state) {
  const c = user.chatId;
  switch (stepName(state)) {
    case 'what':
      if (state.data.base) return b.tg.send(c, '📑 ' + esc(state.data.base) + '\n\nاكتب الشركة والسعر وأي تفصيل ثاني (مثال: أقصى الفرات، +25%):');
      return b.tg.send(c, '🙋 شنو تريد؟ اكتبه بكلامك.\nأمثلة:\n• سويلي حزمة مناقصة كهرباء الوسط 17/2026 لأقصى الفرات بسعر +25%\n' +
        '• اريد كتاب تمديد كفالة 18478\n• دزلي هوية غرفة التجارة وشهادة التأسيس');
    case 'query':
      return b.tg.send(c, '🔍 اكتب اسم الملف أو كلمة منه (مثال: دعوة 16، هوية الغرفة، كفالة 18478).\nإذا تريد ترسل طلب لـ Claude مو بحث، دوس /start وبعدين «اطلب شي».');
    case 'company':
      return b.tg.send(c, '🏢 لأي شركة؟', rows(COMPANIES.map((n, i) => btn(n, 'co:' + i)), 2));
    case 'number':
      return b.tg.send(c, '🔢 اكتب رقم الدعوة أو المناقصة (مثال: LMD-17/2026 أو 12/2026)');
    case 'entity':
      return b.tg.send(c, '🏛️ الجهة المعلنة؟', rows(ENTITIES.map((n, i) => btn(n, 'ent:' + i)), 2));
    case 'files':
      return b.tg.send(c, '📎 إذا عندك ملفات (وثيقة الدعوة، صور، وورد) ارفعها وحدة وحدة. ومن تخلص، أو ما عندك ملفات، دوس أرسل.', FILES_KB);
    case 'reason':
      return b.tg.send(c, '❓ سبب الاعتذار؟', APOLOGY_REASONS.map((r, i) => [btn(r, 'reason:' + i)]));
    case 'notes':
      return b.tg.send(c, '📝 أي ملاحظة لـ Claude؟ (مثلاً: الكمية، شرط خاص، رقم كتاب)', [[btn('بدون ملاحظات', 'notes:none')]]);
    case 'confirm':
      return b.tg.send(c, summary(state), [[btn('✅ أرسل الطلب', 'confirm:send')], [btn('🔄 من جديد', 'confirm:restart'), btn('❌ إلغاء', 'confirm:cancel')]]);
    case 'photo':
      return b.tg.send(c, '📸 صوّر الوصل وأرسله.');
    case 'amount':
      return b.tg.send(c, '💵 شكد المبلغ بالدينار؟ (أرقام بس)');
    case 'description':
      return b.tg.send(c, '🗒️ شنو هذا الوصل؟ (مثال: شراء وثيقة مناقصة المرمر)');
  }
}

export function summary(state) {
  const d = state.data;
  const lines = ['<b>ملخص ' + (state.flow === 'ask' ? 'الطلب' : 'طلب ' + FLOW_NAMES[state.flow]) + '</b>'];
  if (d.text) lines.push('🙋 ' + esc(d.text));
  if (d.company) lines.push('🏢 الشركة: ' + esc(d.company));
  if (d.number) lines.push('🔢 الرقم: ' + esc(d.number));
  if (d.entity) lines.push('🏛️ الجهة: ' + esc(d.entity));
  if (d.reason) lines.push('❓ السبب: ' + esc(d.reason));
  if (d.ref) lines.push('🔗 من النشرة: ' + esc(d.ref));
  if (state.files.length) lines.push('📎 المرفقات: ' + state.files.length + ' ملف');
  if (state.flow !== 'ask') lines.push('📝 ملاحظات: ' + esc(d.notes || 'لا يوجد'));
  return lines.join('\n');
}

// ---------------------------------------------------------------- الأزرار

async function handleCallback(b, user, data, message) {
  const parts = data.split(':');
  const kind = parts[0];
  const value = parts.slice(1).join(':');

  if (kind === 'menu') {
    if (value === 'mine') return showMine(b, user);
    if (value === 'tenders') return showTenders(b, user);
    if (value === 'all') return showAll(b, user);
    if (value === 'admin') return showAdmin(b, user);
    if (value === 'office') return showOffice(b, user);
    if (value === 'browse') { await b.kv.clearState(user.chatId); return browseFolder(b, user, ARCHIVE_FOLDER_ID); }
    if (FLOWS[value]) return startFlow(b, user, value);
    return;
  }
  if (kind === 'mgr') return handleManager(b, user, parts[1], parts.slice(2).join(':'), message);
  if (kind === 'td') return handleTenderButton(b, user, parts[1], parts.slice(2).join(':'), message);
  if (kind === 'ti') return handleItpButton(b, user, parts[1], parts.slice(2).join(':'), message);
  if (kind === 'sf') return sendFoundFile(b, user, value);
  if (kind === 'off') return handleOfficeButton(b, user, value);
  if (kind === 'pf') return printArchiveFile(b, user, value);
  if (kind === 'fd') return browseFolder(b, user, value);
  if (kind === 'rq' && parts[1] === 'files') return sendRequestFiles(b, user, parts.slice(2).join(':'));

  const state = await b.kv.getState(user.chatId);
  if (!state) return b.showMenu(user.chatId, 'الجلسة انتهت، ابدي من جديد 👇');
  const step = stepName(state);

  if (kind === 'loose' && (state.flow === 'loose' || state.flow === 'search') && state.data.text) {
    const text = state.data.text;
    if (value === 'search') {
      await b.watchLog(user, '🔍 بحث: ' + esc(text));
      await startFlow(b, user, 'search', {}, true);
      return runSearch(b, user, text);
    }
    await startFlow(b, user, 'ask', { text }, true);
    return next(b, user, await b.kv.getState(user.chatId));
  }
  if (kind === 'co' && step === 'company') {
    if (!COMPANIES[Number(value)]) return;
    state.data.company = COMPANIES[Number(value)];
    return next(b, user, state);
  }
  if (kind === 'ent' && step === 'entity') {
    const ent = ENTITIES[Number(value)];
    if (!ent) return;
    if (ent.indexOf('أخرى') === 0) { state.awaitText = true; await b.kv.setState(user.chatId, state); return b.tg.send(user.chatId, 'اكتب اسم الجهة:'); }
    state.data.entity = ent;
    return next(b, user, state);
  }
  if (kind === 'reason' && step === 'reason') {
    const r = APOLOGY_REASONS[Number(value)];
    if (!r) return;
    if (r.indexOf('سبب آخر') === 0) { state.awaitText = true; await b.kv.setState(user.chatId, state); return b.tg.send(user.chatId, 'اكتب السبب:'); }
    state.data.reason = r;
    return next(b, user, state);
  }
  if (kind === 'files' && value === 'done' && step === 'files') {
    if (!state.data.text && state.data.base) state.data.text = state.data.base;
    if (!state.data.text) return b.tg.send(user.chatId, '✍️ اكتب شنو تريد بالملفات، وبعدين دوس أرسل.');
    return submit(b, user, state);
  }
  if (kind === 'notes' && value === 'none' && step === 'notes') {
    state.data.notes = '';
    return next(b, user, state);
  }
  if (kind === 'confirm' && (step === 'confirm' || value === 'cancel')) {
    if (value === 'cancel') {
      await discardStaged(b, state);
      await b.kv.clearState(user.chatId);
      return b.showMenu(user.chatId, '❌ انلغى الطلب.');
    }
    if (value === 'restart') { await discardStaged(b, state); return startFlow(b, user, state.flow); }
    if (value === 'send') return submit(b, user, state);
  }
}

// ---------------------------------------------------------------- الكتابة والملفات

async function handleInput(b, user, state, msg) {
  const step = stepName(state);
  const text = (msg.text || '').trim();
  if (state.flow === 'reject') return finishReject(b, user, state, text);
  if (state.flow === 'print' || state.flow === 'screen' || state.flow === 'tender') return handleOfficeInput(b, user, state, msg);

  const fileRef = msg.document ? { id: msg.document.file_id, name: msg.document.file_name } :
    msg.photo ? { id: msg.photo[msg.photo.length - 1].file_id, name: 'صورة_' + Date.now() + '.jpg' } : null;

  if (state.flow === 'search' && text) return runSearch(b, user, text);
  if (state.flow === 'loose') { await b.kv.clearState(user.chatId); return handleLoose(b, user, msg); }
  if (step === 'what' && fileRef) state.step = FLOWS.ask.indexOf('files');
  if (stepName(state) === 'files' && !fileRef && text) {
    state.data.text = [state.data.text || state.data.base, text].filter(Boolean).join('\n');
    await b.kv.setState(user.chatId, state);
    return b.tg.send(user.chatId, '✅ انضافت للطلب. ارفع ملفات أو دوس أرسل.', FILES_KB);
  }
  if (stepName(state) === 'files' || step === 'photo') {
    if (!fileRef) return b.tg.send(user.chatId, '📎 أرسل ملف أو صورة، أو دوس الزر إذا خلصت.');
    const got = await b.tg.download(fileRef.id, fileRef.name);
    const file = await b.drive.put('temp', got);
    state.files.push(file.id);
    if (step === 'photo') return next(b, user, state);
    if (msg.caption) state.data.text = [state.data.text || state.data.base, msg.caption.trim()].filter(Boolean).join('\n');
    await b.kv.setState(user.chatId, state);
    const tail = state.data.text ? 'ارفع غيره، أو دوس أرسل.' : 'ارفع غيره، واكتب شنو تريد بيه، وبعدين دوس أرسل.';
    return b.tg.send(user.chatId, '✅ استلمت: ' + esc(file.name) + '\n' + tail, FILES_KB);
  }
  if (!text) return b.tg.send(user.chatId, 'اكتب جواب، أو /cancel للإلغاء.');
  if (state.awaitText) {
    delete state.awaitText;
    if (step === 'entity') state.data.entity = text;
    if (step === 'reason') state.data.reason = text;
    return next(b, user, state);
  }
  switch (step) {
    case 'what': state.data.text = [state.data.base, text].filter(Boolean).join('\n'); return next(b, user, state);
    case 'company': state.data.company = text; return next(b, user, state);
    case 'number': state.data.number = text; return next(b, user, state);
    case 'entity': state.data.entity = text; return next(b, user, state);
    case 'notes': state.data.notes = text; return next(b, user, state);
    case 'amount': {
      const n = Number(text.replace(/[^\d٠-٩]/g, '').replace(/[٠-٩]/g, ch => String('٠١٢٣٤٥٦٧٨٩'.indexOf(ch))));
      if (!n) return b.tg.send(user.chatId, 'اكتب المبلغ أرقام بس، مثال: 250000');
      state.data.amount = n;
      return next(b, user, state);
    }
    case 'description': state.data.description = text; return saveReceipt(b, user, state);
    default: return b.tg.send(user.chatId, 'دوس على أحد الأزرار فوك 👆');
  }
}

async function discardStaged(b, state) {
  if (!state.files || !state.files.length) return;
  try { await b.drive.trashTemp(state.files); } catch (e) { /* تجاهل */ }
}

// ---------------------------------------------------------------- إرسال الطلب

async function submit(b, user, state) {
  const d = state.data;
  const req = await b.store.create({
    type: FLOW_NAMES[state.flow], chat_id: user.chatId, requester: user.name,
    company: d.company, number: d.number, entity: d.entity, closing: d.closing,
    reason: d.reason, notes: [d.text, d.notes, d.ref].filter(Boolean).join(' | ')
  });
  let made;
  try {
    made = await b.drive.makeRequest({ id: req.id, type: req.type, company: req.company || '', number: req.number || '' }, state.files);
  } catch (e) {
    await b.store.updateStatus(req.id, STATUS.CANCELLED, 'ما انسوّى مجلد الدرايف: ' + e.message);
    throw e;
  }
  await b.store.setFolders(req.id, made.folder_id, made.results_folder_id);
  await b.store.addFiles(req.id, 'attachment', made.files || []);
  await b.kv.clearState(user.chatId);

  await b.tg.send(user.chatId, '✅ انرسل الطلب <b>' + req.id + '</b>\nClaude يشتغل عليه، والملفات توصلك هنا من تجهز (عادة خلال ساعة).');
  const note = '📥 طلب جديد ' + req.id + ' من ' + esc(user.name) + '\n' + summary(state);
  const mgr = b.cfg.manager;
  if (mgr && mgr !== user.id) await b.tg.send(mgr, note);
  // المراقبين يشوفون الطلب ويه ملفاته
  const watchers = b.watchIds().filter(id => id !== user.id);
  let cached = null;
  for (const id of watchers) {
    if (id !== mgr) await b.tg.send(id, note);
    if (made.files && made.files.length) {
      if (!cached) cached = [];
      for (let i = 0; i < made.files.length; i++) {
        if (!cached[i]) { try { cached[i] = await b.drive.get(made.files[i].id, { scope: 'any', max: 45 * 1024 * 1024 }); } catch (e) { cached[i] = { tooBig: true, name: made.files[i].name, url: made.files[i].url }; } }
      }
      await sendDriveFiles(b, id, cached, req.id);
    }
  }
  return req;
}

async function saveReceipt(b, user, state) {
  const d = state.data;
  const saved = await b.drive.receipt({ file: state.files[0], requester: user.name, amount: d.amount, description: d.description });
  for (const id of b.watchIds()) {
    if (id === user.id) continue;
    await sendDriveFiles(b, id, [{ id: saved.id }], '🧾 ' + user.name + ' — ' + d.amount + ' دينار — ' + d.description);
  }
  await b.kv.clearState(user.chatId);
  return b.showMenu(user.chatId, '🧾 انسجل الوصل: ' + Number(d.amount).toLocaleString('en-US') + ' دينار\n' + esc(d.description));
}

async function showMine(b, user) {
  const mine = await b.store.mine(user.chatId, 5);
  if (!mine.length) return b.showMenu(user.chatId, 'ما عندك طلبات بعد.');
  const lines = mine.map(r => {
    const what = r.type === FLOW_NAMES.ask ? String(r.notes || '').slice(0, 60) : (r.company || '') + ' ' + (r.number || '');
    return '• <b>' + r.id + '</b> ' + esc(r.type + ' ' + what) + '\n   الحالة: ' + esc(r.status) + (r.status_note ? ' — ' + esc(r.status_note) : '');
  });
  return b.showMenu(user.chatId, '📋 آخر طلباتك:\n' + lines.join('\n'));
}

// ---------------------------------------------------------------- موافقة المدير والطباعة

async function handleManager(b, user, action, id, message) {
  if (!b.isManager(user.id)) return b.tg.send(user.chatId, '⛔ الموافقة للمدير بس.');
  const req = await b.store.find(id);
  if (!req) return b.tg.send(user.chatId, 'الطلب ' + esc(id) + ' مو موجود.');
  if (action === 'ok') {
    await b.tg.edit(user.chatId, message.message_id, '✅ وافقت على ' + esc(id) + '، جاري الإرسال للطابعة…');
    const printed = await printRequestOnLaptop(b, user, req);
    if (printed.ok) {
      await b.store.updateStatus(id, STATUS.PRINTED, printed.count + ' ملف انرسل للطابعة');
      await b.tg.send(user.chatId, '🖨️ انرسل ' + printed.count + ' ملف للطابعة بالمكتب.');
      await b.tg.send(req.chat_id, '🖨️ المدير وافق على ' + esc(id) + ' وانرسل للطباعة.');
    } else {
      await b.store.updateStatus(id, STATUS.APPROVED, printed.error);
      await b.tg.send(user.chatId, '✅ انسجلت الموافقة، بس ما انطبع: ' + esc(printed.error));
      await b.tg.send(req.chat_id, '✅ المدير وافق على ' + esc(id) + '. ' + esc(printed.error));
    }
    return;
  }
  if (action === 'no') {
    await b.kv.setState(user.chatId, { flow: 'reject', step: 0, data: { id }, files: [] });
    return b.tg.send(user.chatId, '✏️ شنو الملاحظة على ' + esc(id) + '؟ اكتبها وتوصل لـ Claude ومقدم الطلب.');
  }
}

async function finishReject(b, user, state, text) {
  const id = state.data.id;
  const note = text || 'بدون ملاحظة';
  const req = await b.store.updateStatus(id, STATUS.REJECTED, note);
  await b.kv.clearState(user.chatId);
  await b.tg.send(user.chatId, '↩️ رجّعت ' + esc(id) + ' للتعديل.');
  await b.tg.send(req.chat_id, '↩️ المدير رجّع ' + esc(id) + ' للتعديل:\n' + esc(note));
}

