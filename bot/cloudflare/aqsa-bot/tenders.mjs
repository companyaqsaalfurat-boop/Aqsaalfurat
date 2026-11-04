// المناقصات (نفس Tenders.gs): مناقصات المنصة من KV الوسيط، والقائمة المنتقاة القديمة بـ KV (bot:tenders).
import { esc, btn, normalize, daysLeft, todayText, nowText } from './util.mjs';
import { searchWords } from './search.mjs';

export const ITP_GOVS = ['كركوك', 'نينوى', 'صلاح الدين', 'بغداد'];
const GOV_ALIASES = {
  'كركوك': ['كركوك', 'الحويجه', 'داقوق', 'الدبس'], 'نينوى': ['نينوي', 'الموصل', 'موصل', 'تلعفر'],
  'صلاح الدين': ['صلاح الدين', 'تكريت', 'سامراء', 'بيجي', 'الشرقاط'], 'بغداد': ['بغداد']
};
const TENDER_QUERY_WORDS = ['مناقصات', 'المناقصات', 'مناقصه', 'المناقصه', 'اليوم', 'الجديده', 'الجديد', 'جديده', 'المفتوحه', 'مفتوحه',
  'شنو', 'هي', 'اكو', 'بيها', 'بكل', 'كل'];
const TENDER_CLOSED = ['ما تهمنا', 'اعتذرنا', 'منتهية', 'محالة لنا'];

/** «دزلي مناقصات كركوك» → {govs, words, fresh}؛ وإذا عن ملف (ملف، دعوة، رقم…) → null. */
export function tenderQuery(text) {
  const t = normalize(text);
  if (!/مناقص/.test(t) || /ملف|دعوه|رقم|حزم|عرض|كتاب|\d/.test(t)) return null;
  const govs = ITP_GOVS.filter(g => GOV_ALIASES[g].some(a => t.indexOf(normalize(a)) >= 0));
  if (!/مناقصات/.test(t) && !govs.length) return null;
  const aliasWords = [].concat.apply([], ITP_GOVS.map(g => GOV_ALIASES[g].map(normalize)));
  const stop = TENDER_QUERY_WORDS.map(normalize);
  const words = searchWords(t).map(w => w.replace(/^(ب|ل)(?=ال)/, '')).filter(w =>
    stop.indexOf(w) < 0 && aliasWords.indexOf(w) < 0 && !aliasWords.some(a => w.indexOf(a) >= 0) && w.length > 2);
  return { govs, words, fresh: /جديد/.test(t) };
}

export function fmtCost(n) {
  n = Number(n);
  if (!n) return 'غير معروفة';
  if (n >= 1e9) return (n / 1e9).toFixed(2).replace(/\.?0+$/, '') + ' مليار';
  if (n >= 1e6) return Math.round(n / 1e6) + ' مليون';
  return n.toLocaleString('en-US');
}
const itpLink = t => 'https://itp.iq/BUSINESS/tenders/' + t.id;
function whenText(close) {
  const d = daysLeft(close);
  return d === null ? 'الغلق غير معروف' : d === 0 ? '🔴 يغلق اليوم' : d <= 3 ? '🔴 باقي ' + d + ' يوم' : d <= 7 ? '🟠 باقي ' + d + ' يوم' : 'باقي ' + d + ' يوم';
}

/** مناقصات المحافظات المفتوحة، كركوك أول والأقرب غلقاً، بدون «ما تهمنا». */
export async function itpTenders(b) {
  let data = null;
  try { data = b.deps.itp ? await b.deps.itp(b.env) : JSON.parse((await b.env.OFFICE_KV.get('itp')) || 'null'); } catch (e) { data = null; }
  if (!data || !Array.isArray(data.items)) return { ok: false, error: 'itp not synced yet' };
  const skip = await b.kv.getJson('bot:itp_skip', []);
  const items = data.items.filter(t => {
    const d = daysLeft(t.close);
    return ITP_GOVS.indexOf(t.gov) >= 0 && skip.indexOf(t.id) < 0 && (d === null || d >= 0);
  }).sort((a, c) => {
    const ka = a.gov === 'كركوك' ? 0 : 1, kc = c.gov === 'كركوك' ? 0 : 1;
    if (ka !== kc) return ka - kc;
    return a.close < c.close ? -1 : a.close > c.close ? 1 : 0;
  });
  return { ok: true, items, at: data.at };
}

export function itpCard(t) {
  return [
    (t.gov === 'كركوك' ? '📍 ' : '') + '<b>' + esc(t.title) + '</b>',
    esc([t.entity, t.number ? 'رقم ' + t.number : ''].filter(Boolean).join(' · ')),
    esc([t.gov, t.subject].filter(Boolean).join(' · ')) + ' · الكلفة: ' + fmtCost(t.cost) + (t.doc ? ' · الوثيقة: ' + fmtCost(t.doc) : ''),
    '📅 ' + esc(t.close || '—') + ' — ' + whenText(t.close),
    '<a href="' + itpLink(t) + '">صفحة المنصة</a>' + (t.pdf ? ' · <a href="' + esc(t.pdf) + '">الإعلان PDF</a>' : '')
  ].join('\n');
}

function itpButtons(b, t, user) {
  const second = [btn('🚫 ما تهمنا', 'ti:skip:' + t.id)];
  if (user && b.isOwner(user.id)) second.unshift(btn('📑 جهّز إلها حزمة', 'ti:prep:' + t.id));
  return [[btn('🔎 قيّمها: ندخل لو لا؟', 'ti:eval:' + t.id)], second];
}

export function siteButton(b) {
  const base = String(b.env.BOT_PUBLIC_URL || b.env.CANONICAL_ORIGIN || b.deps.origin || '').replace(/\/+$/, '');
  return base ? [{ text: '🌐 كل المناقصات بالموقع', url: base + '/office#tenders' }] : null;
}

export async function showTenderQuery(b, user, q, text) {
  const res = await itpTenders(b);
  if (!res.ok) return b.showMenu(user.chatId, '⚠️ ما كدرت أجيب المناقصات هسة. جرّب بعد شوية.');
  const since = todayText(Date.now() - 2 * 86400000);
  const items = res.items.filter(t => {
    if (q.govs.length && q.govs.indexOf(t.gov) < 0) return false;
    if (q.fresh && !(t.publish >= since)) return false;
    const hay = normalize([t.title, t.entity, t.ministry, t.place, t.subject].join(' '));
    return q.words.every(w => hay.indexOf(w) >= 0);
  });
  const what = [q.fresh ? 'الجديدة' : '', q.govs.join(' و'), q.words.join(' ')].filter(Boolean).join(' · ') || 'المحافظات الأربع';
  if (!items.length) return b.showMenu(user.chatId, '📊 ماكو مناقصات مفتوحة بـ «' + esc(what) + '» بالمنصة هسة.');
  await b.tg.send(user.chatId, '📊 <b>' + items.length + ' مناقصة مفتوحة</b> (' + esc(what) + ')' + (items.length > 10 ? '، هاي أقرب 10 غلقاً:' : ':'));
  for (const t of items.slice(0, 10)) await b.tg.send(user.chatId, itpCard(t), itpButtons(b, t, user));
  const site = siteButton(b);
  if (items.length > 10 && site) await b.tg.send(user.chatId, 'الباقي بالموقع:', [site]);
  if (!b.isOwner(user.id)) await b.watchLog(user, '📊 ' + esc(text));
  return b.showMenu(user.chatId, 'تكدر تدوس «🔎 قيّمها» تحت أي مناقصة حتى ينقيّم: ندخل لو لا.');
}

export async function handleItpButton(b, user, action, id, message) {
  if (action === 'eval') {
    const done = await b.kv.getJson('bot:itp_eval', {});
    if (done[id]) return b.tg.send(user.chatId, 'ℹ️ هاي المناقصة انطلب تقييمها قبل بالطلب <b>' + esc(done[id]) + '</b>. النتيجة توصل للمدير.');
    const res = await itpTenders(b);
    const t = res.ok ? res.items.filter(x => x.id === id)[0] : null;
    if (!t) return b.tg.send(user.chatId, 'المناقصة ما لكيتها (يمكن انغلقت).');
    const text = '🔎 تقييم مناقصة (ندخل لو لا): ' + [t.title, t.entity + (t.ministry ? ' / ' + t.ministry : ''),
      t.number ? 'رقم ' + t.number : '', t.gov, t.cost ? 'الكلفة التخمينية ' + t.cost : '', t.doc ? 'سعر الوثيقة ' + t.doc : '',
      'الغلق ' + t.close, t.pdf ? 'الإعلان ' + t.pdf : ''].filter(Boolean).join(' — ') +
      ' — حللها (الأهلية والسيولة والعمل المماثل والفلوس والشروط) ودز الحكم للمدير. لا تبني الحزمة.';
    const req = await b.submit(user, { flow: 'ask', step: 0, data: { text, ref: itpLink(t) }, files: [] });
    done[id] = req.id;
    const keys = Object.keys(done);
    if (keys.length > 150) keys.slice(0, keys.length - 150).forEach(k => { delete done[k]; });
    return b.kv.putJson('bot:itp_eval', done);
  }
  if (action === 'skip') {
    const skip = await b.kv.getJson('bot:itp_skip', []);
    if (skip.indexOf(id) < 0) skip.unshift(id);
    await b.kv.putJson('bot:itp_skip', skip.slice(0, 200));
    return b.tg.edit(user.chatId, message.message_id, '🚫 انشالت من قائمة البوت: ما تهمنا');
  }
  if (action === 'prep') {
    if (!b.isOwner(user.id)) return b.tg.send(user.chatId, '⛔ تجهيز الحزم لحارث بس. تكدر تدوس «🔎 قيّمها» حتى ينقيّم.');
    const res = await itpTenders(b);
    const t = res.ok ? res.items.filter(x => x.id === id)[0] : null;
    if (!t) return b.tg.send(user.chatId, 'المناقصة ما لكيتها (يمكن انغلقت).');
    return b.startFlow(user, 'ask', {
      base: 'جهّز حزمة مناقصة: ' + [t.title, t.entity, t.number ? 'رقم ' + t.number : '', t.close ? 'الغلق ' + t.close : ''].filter(Boolean).join(' — '),
      ref: itpLink(t)
    });
  }
}

/** نص النشرة: العدد بكل محافظة، الجديد من أمس، واللي يغلق خلال 3 أيام. */
export function itpBriefText(items) {
  const counts = ITP_GOVS.map(g => g + ' ' + items.filter(t => t.gov === g).length).join('، ');
  const yesterday = todayText(Date.now() - 86400000);
  const fresh = items.filter(t => t.publish >= yesterday);
  const urgent = items.filter(t => { const d = daysLeft(t.close); return d !== null && d <= 3; });
  const line = t => '• ' + esc(t.gov + ' | ' + String(t.title).slice(0, 70)) + ' — ' + esc(String(t.close).slice(0, 10));
  const out = ['📰 <b>مناقصات ' + todayText() + '</b> (من منصة الإعلانات الموحدة)', '📊 مفتوحة بالمحافظات الخمس: ' + items.length + ' (' + counts + ')'];
  if (fresh.length) out.push('', '🆕 <b>جديدة (' + fresh.length + '):</b>', fresh.slice(0, 6).map(line).join('\n'));
  if (urgent.length) out.push('', '⏰ <b>تغلق خلال 3 أيام (' + urgent.length + '):</b>', urgent.slice(0, 6).map(line).join('\n'));
  return out.join('\n');
}

/** النشرة الصباحية للمدير (cron الوسيط 7:50 بغداد بدل مشغّل Apps Script). */
export async function dailyTenderBrief(b) {
  const res = await itpTenders(b);
  const mgr = b.cfg.manager;
  if (!res.ok || !mgr) { console.log('brief skipped', res.error || 'no manager'); return false; }
  const kb = [[btn('📊 عرض المناقصات', 'menu:tenders')]];
  const site = siteButton(b);
  if (site) kb.push(site);
  await b.tg.send(mgr, itpBriefText(res.items), kb);
  return true;
}

export async function showTenders(b, user) {
  const res = await itpTenders(b);
  if (res.ok) {
    const items = res.items;
    await b.tg.send(user.chatId, itpBriefText(items));
    for (const t of items.slice(0, 10)) await b.tg.send(user.chatId, itpCard(t), itpButtons(b, t, user));
    const site = siteButton(b);
    if (items.length > 10 && site) await b.tg.send(user.chatId, 'عرضت أول 10 من ' + items.length + '. الباقي بالموقع:', [site]);
    return b.showMenu(user.chatId, '📊 ' + items.length + ' مناقصة مفتوحة بالمحافظات الخمس.');
  }
  return showSheetTenders(b, user);
}

// ---------------------------------------------------------------- القائمة المنتقاة القديمة (tenders_sync)

export async function listTenders(b) { return b.kv.getJson('bot:tenders', []); }

export async function syncTenders(b, tenders) {
  const list = await listTenders(b);
  const index = {};
  list.forEach((t, i) => { index[t.key] = i; });
  let added = 0, updated = 0;
  for (const t of tenders || []) {
    if (!t || !t.key) continue;
    const row = { key: String(t.key), added: t.added || todayText(), entity: t.entity || '', title: t.title || '', number: t.number || '', gov: t.gov || '',
      category: t.category || '', cost: t.cost || '', closing: t.closing || '', link: t.link || '', fit: t.fit || '', notes: t.notes || '',
      status: t.status || 'جديدة', updated: nowText() };
    const at = index[row.key];
    if (at !== undefined) {
      const old = list[at];
      row.added = old.added;
      if (old.status && old.status !== 'جديدة') row.status = old.status;
      list[at] = row;
      updated++;
    } else {
      index[row.key] = list.length;
      list.push(row);
      added++;
    }
  }
  await b.kv.putJson('bot:tenders', list.slice(-2000));
  return { added, updated };
}

async function openTenders(b) {
  return (await listTenders(b)).filter(t => {
    if (TENDER_CLOSED.indexOf(t.status) >= 0) return false;
    const d = daysLeft(t.closing);
    return d === null || d >= 0;
  }).sort((a, c) => {
    const ka = a.gov === 'كركوك' ? 0 : 1, kc = c.gov === 'كركوك' ? 0 : 1;
    if (ka !== kc) return ka - kc;
    const da = daysLeft(a.closing), dc = daysLeft(c.closing);
    return (da === null ? 9999 : da) - (dc === null ? 9999 : dc);
  });
}

function tenderCard(t) {
  const lines = [
    (t.gov === 'كركوك' ? '📍 ' : '') + '<b>' + esc(t.title) + '</b>',
    esc([t.entity, t.number ? 'رقم ' + t.number : ''].filter(Boolean).join(' · ')),
    esc([t.gov, t.category].filter(Boolean).join(' · ')) + ' · الكلفة: ' + fmtCost(t.cost),
    '📅 ' + esc(t.closing || '—') + ' — ' + whenText(t.closing)
  ];
  if (t.fit) lines.push('✔️ الأهلية: ' + esc(t.fit));
  if (t.notes) lines.push('📝 ' + esc(t.notes));
  if (t.link) lines.push('<a href="' + esc(t.link) + '">فتح الإعلان</a>');
  return lines.join('\n');
}

async function briefText(b) {
  const raw = await b.kv.getJson('bot:last_brief', null);
  if (!raw) return '';
  return '📰 <b>نشرة ' + esc(raw.date || '') + '</b>\n' + esc(raw.body || raw.headline || '');
}

async function showSheetTenders(b, user) {
  const brief = await briefText(b);
  const open = await openTenders(b);
  if (brief) await b.tg.send(user.chatId, brief);
  if (!open.length) return b.showMenu(user.chatId, 'ماكو مناقصات مفتوحة بالقائمة حالياً.');
  for (const t of open.slice(0, 10)) await b.tg.send(user.chatId, tenderCard(t), [[btn('📑 جهّز إلها حزمة', 'td:prep:' + t.key), btn('🚫 ما تهمنا', 'td:skip:' + t.key)]]);
  return b.showMenu(user.chatId, '📊 ' + open.length + ' مناقصة مفتوحة' + (open.length > 10 ? ' (عرضت أول 10)' : '') + '.');
}

async function setTenderStatus(b, key, status) {
  const list = await listTenders(b);
  const t = list.find(x => x.key === key);
  if (!t) return null;
  t.status = status;
  t.updated = nowText();
  await b.kv.putJson('bot:tenders', list);
  return t;
}

export async function handleTenderButton(b, user, action, key, message) {
  const t = (await listTenders(b)).find(x => x.key === key);
  if (!t) return b.tg.send(user.chatId, 'المناقصة مو موجودة بالقائمة.');
  if (action === 'skip') {
    await setTenderStatus(b, key, 'ما تهمنا');
    return b.tg.edit(user.chatId, message.message_id, '🚫 ' + esc(t.title) + '\n(انشالت من القائمة: ما تهمنا)');
  }
  if (action === 'prep') {
    if (!b.isOwner(user.id)) return b.tg.send(user.chatId, '⛔ تجهيز الحزم لحارث بس.');
    await setTenderStatus(b, key, 'قيد الدراسة');
    return b.startFlow(user, 'ask', {
      base: 'جهّز حزمة مناقصة: ' + [t.title, t.entity, t.number ? 'رقم ' + t.number : '', t.closing ? 'الغلق ' + t.closing : ''].filter(Boolean).join(' — '),
      ref: t.link || ''
    });
  }
}

/** النشرة القديمة (tenders_sync --push). */
export async function pushBrief(b, target) {
  const open = await openTenders(b);
  const urgent = open.filter(t => { const d = daysLeft(t.closing); return d !== null && d <= 3; }).length;
  const kirkuk = open.filter(t => t.gov === 'كركوك').length;
  const text = (await briefText(b)) + '\n\n📊 مفتوحة: ' + open.length + ' · كركوك: ' + kirkuk + ' · تغلق خلال 3 أيام: ' + urgent;
  const targets = (target === 'all' ? b.cfg.allowed.concat([b.cfg.manager]) : [b.cfg.manager]).filter((t, i, a) => t && a.indexOf(t) === i);
  for (const id of targets) await b.tg.send(id, text, [[btn('📊 عرض المناقصات', 'menu:tenders')]]);
  return targets.length;
}
