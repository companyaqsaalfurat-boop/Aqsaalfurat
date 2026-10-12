/**
 * المناقصات اليومية.
 *
 * المصدر الأساسي (بدون Claude ولا توكنز): وسيط Cloudflare يسحب منصة itp.iq كل نص ساعة،
 * والبوت ياخذها منه (/office/itp). زر "📊 مناقصات اليوم" يعرضها، و dailyTenderBrief
 * (مشغّل يومي 7:50 الصبح، ينصب بـ installDailyBrief) يرسل النشرة للمدير.
 *
 * المصدر القديم: Claude يرسل قائمة منتقاة (tenders_sync) لورقة «المناقصات». تنعرض بس إذا الوسيط ما رد.
 */

const TENDER_HEADERS = [
  'المفتاح', 'تاريخ الإضافة', 'الجهة', 'العنوان', 'الرقم', 'المحافظة', 'النوع',
  'الكلفة (دينار)', 'الغلق', 'الرابط', 'الأهلية', 'ملاحظات', 'الحالة', 'آخر تحديث'
];

// حالات تعني إن المناقصة ما تنعرض بعد بقائمة اليوم
const TENDER_CLOSED = ['ما تهمنا', 'اعتذرنا', 'منتهية', 'محالة لنا'];

function tendersSheet_() {
  const ss = SpreadsheetApp.openById(prop_('SHEET_ID'));
  let sh = ss.getSheetByName('المناقصات');
  if (!sh) {
    sh = ss.insertSheet('المناقصات');
    sh.appendRow(TENDER_HEADERS);
    sh.setFrozenRows(1);
    sh.setRightToLeft(true);
  }
  return sh;
}

/** الجدول يحوّل "1/2026" و"2026-10-20" لتواريخ تلقائياً، فنرجعها نص. */
function cellText_(v) {
  if (Object.prototype.toString.call(v) !== '[object Date]') return v;
  return Utilities.formatDate(v, 'Asia/Baghdad', 'yyyy-MM-dd');
}

function rowToTender_(r) {
  return {
    key: r[0], added: cellText_(r[1]), entity: r[2], title: r[3], number: r[4], gov: r[5], category: r[6],
    cost: r[7], closing: cellText_(r[8]), link: r[9], fit: r[10], notes: r[11], status: r[12], updated: r[13]
  };
}

/** أعمدة التاريخ والرقم تنكتب كنص حتى الجدول ما يحوّلها. */
function textColumns_(sh) {
  [2, 5, 9, 14].forEach(function (c) { sh.getRange(2, c, 2000, 1).setNumberFormat('@'); });
}

function listTenders_() {
  const values = tendersSheet_().getDataRange().getValues();
  const out = [];
  for (let i = 1; i < values.length; i++) {
    if (values[i][0] && values[i][0] !== TENDER_HEADERS[0]) out.push(rowToTender_(values[i]));
  }
  return out;
}

/** يضيف أو يحدّث المناقصات حسب المفتاح. حالة يغيّرها الموظفين بالبوت ما تنكتب فوقها. */
function syncTenders_(tenders) {
  const sh = tendersSheet_();
  textColumns_(sh);
  const values = sh.getDataRange().getValues();
  const index = {};
  for (let i = 1; i < values.length; i++) index[values[i][0]] = i + 1;
  let added = 0, updated = 0;
  tenders.forEach(function (t) {
    if (!t.key) return;
    const row = [
      t.key, t.added || today_(), t.entity || '', t.title || '', t.number || '', t.gov || '',
      t.category || '', t.cost || '', t.closing || '', t.link || '', t.fit || '', t.notes || '',
      t.status || 'جديدة', now_()
    ];
    const at = index[t.key];
    if (at) {
      const old = values[at - 1];
      row[1] = cellText_(old[1]);                                  // تاريخ الإضافة الأصلي
      if (old[12] && old[12] !== 'جديدة') row[12] = old[12]; // حالة اختارها موظف
      sh.getRange(at, 1, 1, row.length).setValues([row]);
      updated++;
    } else {
      sh.appendRow(row);
      added++;
    }
  });
  return { added: added, updated: updated };
}

function today_() {
  return Utilities.formatDate(new Date(), 'Asia/Baghdad', 'yyyy-MM-dd');
}

/** عدد الأيام لحد الغلق. null إذا التاريخ مو بصيغة yyyy-MM-dd. */
function daysLeft_(closing) {
  const m = String(closing || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  const t = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const now = new Date(today_().replace(/-/g, '/'));
  return Math.round((t - now) / 86400000);
}

function openTenders_() {
  return listTenders_().filter(function (t) {
    if (TENDER_CLOSED.indexOf(t.status) >= 0) return false;
    const d = daysLeft_(t.closing);
    return d === null || d >= 0;
  }).sort(function (a, b) {
    const ka = a.gov === 'كركوك' ? 0 : 1, kb = b.gov === 'كركوك' ? 0 : 1;
    if (ka !== kb) return ka - kb;
    const da = daysLeft_(a.closing), db = daysLeft_(b.closing);
    return (da === null ? 9999 : da) - (db === null ? 9999 : db);
  });
}

function fmtCost_(n) {
  n = Number(n);
  if (!n) return 'غير معروفة';
  if (n >= 1e9) return (n / 1e9).toFixed(2).replace(/\.?0+$/, '') + ' مليار';
  if (n >= 1e6) return Math.round(n / 1e6) + ' مليون';
  return n.toLocaleString('en-US');
}

function tenderCard_(t) {
  const d = daysLeft_(t.closing);
  const when = d === null ? 'الغلق غير معروف' : d === 0 ? '🔴 يغلق اليوم' : d <= 3 ? '🔴 باقي ' + d + ' يوم' :
    d <= 7 ? '🟠 باقي ' + d + ' يوم' : 'باقي ' + d + ' يوم';
  const lines = [
    (t.gov === 'كركوك' ? '📍 ' : '') + '<b>' + escapeHtml_(t.title) + '</b>',
    escapeHtml_([t.entity, t.number ? 'رقم ' + t.number : ''].filter(Boolean).join(' · ')),
    escapeHtml_([t.gov, t.category].filter(Boolean).join(' · ')) + ' · الكلفة: ' + fmtCost_(t.cost),
    '📅 ' + escapeHtml_(t.closing || '—') + ' — ' + when
  ];
  if (t.fit) lines.push('✔️ الأهلية: ' + escapeHtml_(t.fit));
  if (t.notes) lines.push('📝 ' + escapeHtml_(t.notes));
  if (t.link) lines.push('<a href="' + escapeHtml_(t.link) + '">فتح الإعلان</a>');
  return lines.join('\n');
}

function tenderButtons_(t) {
  return [[btn_('📑 جهّز إلها حزمة', 'td:prep:' + t.key), btn_('🚫 ما تهمنا', 'td:skip:' + t.key)]];
}

function briefText_() {
  const raw = prop_('LAST_BRIEF');
  if (!raw) return '';
  const b = JSON.parse(raw);
  return '📰 <b>نشرة ' + escapeHtml_(b.date || '') + '</b>\n' + escapeHtml_(b.body || b.headline || '');
}

// ---------------------------------------------------------------- مناقصات المنصة (من الوسيط)

const ITP_GOVS = ['كركوك', 'نينوى', 'صلاح الدين', 'الأنبار', 'بغداد'];
const GOV_ALIASES = {
  'كركوك': ['كركوك', 'الحويجه', 'داقوق', 'الدبس'], 'نينوى': ['نينوي', 'الموصل', 'موصل', 'تلعفر'],
  'صلاح الدين': ['صلاح الدين', 'تكريت', 'سامراء', 'بيجي', 'الشرقاط'], 'الأنبار': ['الانبار', 'الرمادي', 'الفلوجه', 'هيت', 'حديثه', 'القائم'],
  'بغداد': ['بغداد']
};
const TENDER_QUERY_WORDS = ['مناقصات', 'المناقصات', 'مناقصه', 'المناقصه', 'اليوم', 'الجديده', 'الجديد', 'جديده', 'المفتوحه', 'مفتوحه',
  'شنو', 'هي', 'اكو', 'بيها', 'بكل', 'كل'];

/**
 * «دزلي مناقصات كركوك» أو «شنو مناقصات غاز الشمال»: يرجّع {govs, words}، وإذا الكلام عن ملف
 * (ملف، دعوة 16، رقم، حزمة...) يرجّع null حتى يروح للبحث بالأرشيف.
 */
function tenderQuery_(text) {
  const t = normalize_(text);
  if (!/مناقص/.test(t) || /ملف|دعوه|رقم|حزم|عرض|كتاب|\d/.test(t)) return null;
  const govs = ITP_GOVS.filter(function (g) {
    return GOV_ALIASES[g].some(function (a) { return t.indexOf(normalize_(a)) >= 0; });
  });
  if (!/مناقصات/.test(t) && !govs.length) return null;
  const aliasWords = [].concat.apply([], ITP_GOVS.map(function (g) { return GOV_ALIASES[g].map(normalize_); }));
  const words = searchWords_(t).map(function (w) { return w.replace(/^(ب|ل)(?=ال)/, ''); }).filter(function (w) {
    return TENDER_QUERY_WORDS.map(normalize_).indexOf(w) < 0 && aliasWords.indexOf(w) < 0 &&
      !aliasWords.some(function (a) { return w.indexOf(a) >= 0; }) && w.length > 2;
  });
  return { govs: govs, words: words, fresh: /جديد/.test(t) };
}

/** يرد على «دزلي مناقصات ...» من بيانات المنصة (بدون Claude). */
function showTenderQuery_(user, q, text) {
  const res = itpTenders_();
  if (!res.ok) return showMenu_(user.chatId, '⚠️ ما كدرت أجيب المناقصات هسة. جرّب بعد شوية.');
  const since = Utilities.formatDate(new Date(Date.now() - 2 * 86400000), 'Asia/Baghdad', 'yyyy-MM-dd');
  const items = res.items.filter(function (t) {
    if (q.govs.length && q.govs.indexOf(t.gov) < 0) return false;
    if (q.fresh && !(t.publish >= since)) return false;
    const hay = normalize_([t.title, t.entity, t.ministry, t.place, t.subject].join(' '));
    return q.words.every(function (w) { return hay.indexOf(w) >= 0; });
  });
  const what = [q.fresh ? 'الجديدة' : '', q.govs.join(' و'), q.words.join(' ')].filter(Boolean).join(' · ') || 'المحافظات الخمس';
  if (!items.length) return showMenu_(user.chatId, '📊 ماكو مناقصات مفتوحة بـ «' + escapeHtml_(what) + '» بالمنصة هسة.');
  // «مناقصات كركوك»: كلها؛ غيرها أقرب 10
  const max = q.govs.length === 1 && q.govs[0] === 'كركوك' ? 40 : 10;
  send_(user.chatId, '📊 <b>' + items.length + ' مناقصة مفتوحة</b> (' + escapeHtml_(what) + ')' + (items.length > max ? '، هاي أقرب ' + max + ' غلقاً:' : ':'));
  items.slice(0, max).forEach(function (t) { send_(user.chatId, itpCard_(t), itpButtons_(t, user)); });
  const site = siteButton_();
  if (items.length > max && site) send_(user.chatId, 'الباقي بالموقع:', [site]);
  if (!isOwner_(user.id)) watchLog_(user, '📊 ' + escapeHtml_(text));
  showMenu_(user.chatId, 'تكدر تدوس «🔎 قيّمها» تحت أي مناقصة حتى ينقيّم: ندخل لو لا.');
}

/** مناقصات المحافظات الخمس المفتوحة من الوسيط، كركوك أولاً والأقرب غلقاً، بدون اللي انشالت بـ «ما تهمنا». */
function itpTenders_() {
  const res = workerCall_('/office/itp');
  if (!res.ok) return res;
  const skip = JSON.parse(prop_('ITP_SKIP') || '[]');
  const items = (res.items || []).filter(function (t) {
    const d = daysLeft_(t.close);
    return ITP_GOVS.indexOf(t.gov) >= 0 && skip.indexOf(t.id) < 0 && (d === null || d >= 0);
  }).sort(function (a, b) {
    const ka = a.gov === 'كركوك' ? 0 : 1, kb = b.gov === 'كركوك' ? 0 : 1;
    if (ka !== kb) return ka - kb;
    return a.close < b.close ? -1 : a.close > b.close ? 1 : 0;
  });
  return { ok: true, items: items, at: res.at };
}

function itpLink_(t) { return 'https://itp.iq/BUSINESS/tenders/' + t.id; }

function whenText_(close) {
  const d = daysLeft_(close);
  return d === null ? 'الغلق غير معروف' : d === 0 ? '🔴 يغلق اليوم' : d <= 3 ? '🔴 باقي ' + d + ' يوم' :
    d <= 7 ? '🟠 باقي ' + d + ' يوم' : 'باقي ' + d + ' يوم';
}

function itpCard_(t) {
  const lines = [
    (t.gov === 'كركوك' ? '📍 ' : '') + '<b>' + escapeHtml_(t.title) + '</b>',
    escapeHtml_([t.entity, t.number ? 'رقم ' + t.number : ''].filter(Boolean).join(' · ')),
    escapeHtml_([t.gov, t.subject].filter(Boolean).join(' · ')) + ' · الكلفة: ' + fmtCost_(t.cost) +
      (t.doc ? ' · الوثيقة: ' + fmtCost_(t.doc) : ''),
    '📅 ' + escapeHtml_(t.close || '—') + ' — ' + whenText_(t.close),
    '<a href="' + itpLink_(t) + '">صفحة المنصة</a>' + (t.pdf ? ' · <a href="' + escapeHtml_(t.pdf) + '">الإعلان PDF</a>' : '')
  ];
  return lines.join('\n');
}

function itpButtons_(t, user) {
  const second = [btn_('🚫 ما تهمنا', 'ti:skip:' + t.id)];
  if (user && isOwner_(user.id)) second.unshift(btn_('📑 جهّز إلها حزمة', 'ti:prep:' + t.id));
  return [[btn_('🔎 قيّمها: ندخل لو لا؟', 'ti:eval:' + t.id)], second];
}

function siteButton_() {
  const base = workerBase_();
  return base ? [{ text: '🌐 كل المناقصات بالموقع', url: base + '/office#tenders' }] : null;
}

/** «🔎 قيّمها» و«📑 جهّز» يبدون طلب (هنا بس يشتغل Claude، لمّا أحد يطلب)، و«🚫» يشيلها من قائمة البوت. */
function handleItpButton_(user, action, id, message) {
  if (action === 'open') {
    const res = itpTenders_();
    const t = res.ok ? res.items.filter(function (x) { return x.id === id; })[0] : null;
    if (!t) return send_(user.chatId, 'المناقصة ما لكيتها (يمكن انغلقت).');
    send_(user.chatId, itpCard_(t), itpButtons_(t, user));
    if (!isOwner_(user.id)) watchLog_(user, '📄 فتح مناقصة: ' + escapeHtml_(t.title));
    return sendItpPdf_(user.chatId, t);
  }
  if (action === 'eval') {
    const done = JSON.parse(prop_('ITP_EVAL') || '{}');
    if (done[id]) return send_(user.chatId, 'ℹ️ هاي المناقصة انطلب تقييمها قبل بالطلب <b>' + escapeHtml_(done[id]) + '</b>. النتيجة توصل للمدير.');
    const res = itpTenders_();
    const t = res.ok ? res.items.filter(function (x) { return x.id === id; })[0] : null;
    if (!t) return send_(user.chatId, 'المناقصة ما لكيتها (يمكن انغلقت).');
    const text = '🔎 تقييم مناقصة (ندخل لو لا): ' + [t.title, t.entity + (t.ministry ? ' / ' + t.ministry : ''),
      t.number ? 'رقم ' + t.number : '', t.gov, t.cost ? 'الكلفة التخمينية ' + t.cost : '', t.doc ? 'سعر الوثيقة ' + t.doc : '',
      'الغلق ' + t.close, t.pdf ? 'الإعلان ' + t.pdf : ''].filter(Boolean).join(' — ') +
      ' — حللها (الأهلية والسيولة والعمل المماثل والفلوس والشروط) ودز الحكم للمدير. لا تبني الحزمة.';
    const state = { flow: 'ask', step: 0, data: { text: text, ref: itpLink_(t) }, files: [] };
    done[id] = submit_(user, state).id;
    const keys = Object.keys(done);
    if (keys.length > 150) keys.slice(0, keys.length - 150).forEach(function (k) { delete done[k]; });
    setProp_('ITP_EVAL', JSON.stringify(done));
    return;
  }
  if (action === 'skip') {
    const skip = JSON.parse(prop_('ITP_SKIP') || '[]');
    if (skip.indexOf(id) < 0) skip.unshift(id);
    setProp_('ITP_SKIP', JSON.stringify(skip.slice(0, 200)));
    return edit_(user.chatId, message.message_id, '🚫 انشالت من قائمة البوت: ما تهمنا');
  }
  if (action === 'prep') {
    if (!isOwner_(user.id)) return send_(user.chatId, '⛔ تجهيز الحزم لحارث بس. تكدر تدوس «🔎 قيّمها» حتى ينقيّم.');
    const res = itpTenders_();
    const t = res.ok ? res.items.filter(function (x) { return x.id === id; })[0] : null;
    if (!t) return send_(user.chatId, 'المناقصة ما لكيتها (يمكن انغلقت).');
    return startFlow_(user, 'ask', {
      base: 'جهّز حزمة مناقصة: ' + [t.title, t.entity, t.number ? 'رقم ' + t.number : '', t.close ? 'الغلق ' + t.close : '']
        .filter(Boolean).join(' — '),
      ref: itpLink_(t)
    });
  }
}

/**
 * النشرة: العدد بكل محافظة، كل كركوك، الجديد من أمس، واللي يغلق خلال 3 أيام.
 * كل سطر إله رقم، وتحتها أزرار «📄 رقم» تفتح المناقصة (التفاصيل + ملف الإعلان) بدون ما أحد يطلب.
 * يرجّع {text, kb}.
 */
function itpBrief_(items) {
  const counts = ITP_GOVS.map(function (g) {
    return g + ' ' + items.filter(function (t) { return t.gov === g; }).length;
  }).join('، ');
  const yesterday = Utilities.formatDate(new Date(Date.now() - 86400000), 'Asia/Baghdad', 'yyyy-MM-dd');
  const fresh = items.filter(function (t) { return t.publish >= yesterday; });
  const urgent = items.filter(function (t) { const d = daysLeft_(t.close); return d !== null && d <= 3; });
  const kirkuk = items.filter(function (t) { return t.gov === 'كركوك'; });
  const nums = {}, order = [];
  const num = function (t) { if (!nums[t.id]) { order.push(t); nums[t.id] = order.length; } return nums[t.id]; };
  const line = function (t) {
    return num(t) + '. ' + escapeHtml_(t.gov + ' | ' + String(t.title).slice(0, 65)) + ' — ' + escapeHtml_(String(t.close).slice(0, 10));
  };
  const out = ['📰 <b>مناقصات ' + today_() + '</b> (من منصة الإعلانات الموحدة)',
    '📊 مفتوحة بالمحافظات الخمس: ' + items.length + ' (' + counts + ')'];
  // كركوك كلها، مو بس الإنشائي ولا أول كم وحدة
  if (kirkuk.length) out.push('', '📍 <b>كل مناقصات كركوك (' + kirkuk.length + '):</b>', kirkuk.slice(0, 30).map(line).join('\n'));
  if (fresh.length) out.push('', '🆕 <b>جديدة (' + fresh.length + '):</b>', fresh.slice(0, 8).map(line).join('\n'));
  if (urgent.length) out.push('', '⏰ <b>تغلق خلال 3 أيام (' + urgent.length + '):</b>', urgent.slice(0, 8).map(line).join('\n'));
  out.push('', '👇 دوس رقم المناقصة حتى توصلك تفاصيلها وملف الإعلان.');
  let text = out.join('\n');
  if (text.length > 4000) text = text.slice(0, 3990) + '\n…';
  const kb = rows_(order.slice(0, 60).map(function (t, i) { return btn_('📄 ' + (i + 1), 'ti:open:' + t.id); }), 6);
  return { text: text, kb: kb };
}

/** للتوافق مع أي مكان يستعمل النص بس. */
function itpBriefText_(items) { return itpBrief_(items).text; }

/** مشغّل يومي: النشرة للمدير بدون Claude. */
function dailyTenderBrief() {
  const res = itpTenders_();
  const mgr = prop_('MANAGER_ID');
  if (!res.ok || !mgr) { console.log('brief skipped', res.error || 'no manager'); return; }
  const b = itpBrief_(res.items);
  const kb = b.kb.concat([[btn_('📊 عرض المناقصات', 'menu:tenders')]]);
  const site = siteButton_();
  if (site) kb.push(site);
  send_(mgr, b.text, kb);
}

/** شغّلها مرة وحدة من المحرر: نشرة المناقصات للمدير كل يوم الساعة 7:50 الصبح بتوقيت بغداد. */
function installDailyBrief() {
  ScriptApp.getProjectTriggers().forEach(function (tr) {
    if (tr.getHandlerFunction() === 'dailyTenderBrief') ScriptApp.deleteTrigger(tr);
  });
  ScriptApp.newTrigger('dailyTenderBrief').timeBased().atHour(7).nearMinute(50).everyDays(1).inTimezone('Asia/Baghdad').create();
  console.log('انضاف: نشرة المناقصات للمدير كل يوم 7:50 الصبح.');
}

/** زر "📊 مناقصات اليوم": من المنصة عبر الوسيط (كل كركوك + أقرب 5 من الباقي)، وإذا الوسيط ما رد فالقائمة المنتقاة القديمة. */
function showTenders_(user) {
  const res = itpTenders_();
  if (res.ok) {
    const items = res.items;
    const b = itpBrief_(items);
    send_(user.chatId, b.text, b.kb);
    // كل مناقصات كركوك بكروت، وبعدها أقرب 5 من باقي المحافظات
    const kirkuk = items.filter(function (t) { return t.gov === 'كركوك'; });
    const others = items.filter(function (t) { return t.gov !== 'كركوك'; });
    const shown = kirkuk.slice(0, 40).concat(others.slice(0, 5));
    shown.forEach(function (t) { send_(user.chatId, itpCard_(t), itpButtons_(t, user)); });
    const site = siteButton_();
    if (items.length > shown.length && site) send_(user.chatId, 'عرضت كل كركوك (' + kirkuk.length + ') و' + Math.min(5, others.length) + ' من باقي المحافظات. الكل بالموقع:', [site]);
    return showMenu_(user.chatId, '📊 ' + items.length + ' مناقصة مفتوحة بالمحافظات الخمس.');
  }
  return showSheetTenders_(user);
}

/** القائمة المنتقاة القديمة (ورقة «المناقصات»): النشرة + كل مناقصة مفتوحة ويه أزرارها. */
function showSheetTenders_(user) {
  const brief = briefText_();
  const open = openTenders_();
  if (brief) send_(user.chatId, brief);
  if (!open.length) return showMenu_(user.chatId, 'ماكو مناقصات مفتوحة بالقائمة حالياً.');
  open.slice(0, 10).forEach(function (t) { send_(user.chatId, tenderCard_(t), tenderButtons_(t)); });
  showMenu_(user.chatId, '📊 ' + open.length + ' مناقصة مفتوحة' + (open.length > 10 ? ' (عرضت أول 10)' : '') + '.');
}

function findTender_(key) {
  const sh = tendersSheet_();
  const values = sh.getDataRange().getValues();
  for (let i = 1; i < values.length; i++) {
    if (values[i][0] === key) return { row: i + 1, tender: rowToTender_(values[i]) };
  }
  return null;
}

function setTenderStatus_(key, status) {
  const found = findTender_(key);
  if (!found) return null;
  tendersSheet_().getRange(found.row, 13, 1, 2).setValues([[status, now_()]]);
  return found.tender;
}

function handleTenderButton_(user, action, key, message) {
  const found = findTender_(key);
  if (!found) return send_(user.chatId, 'المناقصة مو موجودة بالقائمة.');
  const t = found.tender;
  if (action === 'skip') {
    setTenderStatus_(key, 'ما تهمنا');
    return edit_(user.chatId, message.message_id, '🚫 ' + escapeHtml_(t.title) + '\n(انشالت من القائمة: ما تهمنا)');
  }
  if (action === 'prep') {
    if (!isOwner_(user.id)) return send_(user.chatId, '⛔ تجهيز الحزم لحارث بس.');
    setTenderStatus_(key, 'قيد الدراسة');
    return startFlow_(user, 'ask', {
      base: 'جهّز حزمة مناقصة: ' + [t.title, t.entity, t.number ? 'رقم ' + t.number : '', t.closing ? 'الغلق ' + t.closing : '']
        .filter(Boolean).join(' — '),
      ref: t.link || ''
    });
  }
}

/** ترسل النشرة للمدير (وللكل إذا target = all) ويه زر يفتح القائمة. */
function pushBrief_(target) {
  const open = openTenders_();
  const urgent = open.filter(function (t) { const d = daysLeft_(t.closing); return d !== null && d <= 3; }).length;
  const kirkuk = open.filter(function (t) { return t.gov === 'كركوك'; }).length;
  const text = briefText_() + '\n\n📊 مفتوحة: ' + open.length + ' · كركوك: ' + kirkuk + ' · تغلق خلال 3 أيام: ' + urgent;
  let targets = target === 'all' ? allowedIds_().concat([prop_('MANAGER_ID')]) : [prop_('MANAGER_ID')];
  targets = targets.filter(function (t, i, a) { return t && a.indexOf(t) === i; });
  targets.forEach(function (id) { send_(id, text, [[btn_('📊 عرض المناقصات', 'menu:tenders')]]); });
  return targets.length;
}

/** يدز ملف إعلان المناقصة (PDF من المنصة) كمستند. إذا ما صار، الرابط موجود بالكارت. */
function sendItpPdf_(chatId, t) {
  if (!/^https:\/\//.test(t.pdf || '')) return;
  try {
    const res = UrlFetchApp.fetch(t.pdf, { muteHttpExceptions: true, followRedirects: true,
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/126.0 Safari/537.36' } });
    if (res.getResponseCode() !== 200) return;
    const bytes = res.getContent();
    if (bytes.length > 45 * 1024 * 1024) return;
    const name = ('إعلان ' + String(t.title).replace(/[\\/:*?"<>|]/g, ' ').slice(0, 70) + (t.number ? ' ' + String(t.number).replace(/[\\/]/g, '-') : '')).trim() + '.pdf';
    const blob = Utilities.newBlob(bytes, 'application/pdf', name);
    UrlFetchApp.fetch(tgUrl_('sendDocument'), { method: 'post', muteHttpExceptions: true,
      payload: { chat_id: String(chatId), document: blob, caption: '📄 ملف الإعلان — ' + String(t.title).slice(0, 150) } });
  } catch (e) { console.warn('itp pdf: ' + e); }
}
