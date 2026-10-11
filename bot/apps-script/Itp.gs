/**
 * بحث مباشر بمنصة الإعلانات الموحدة itp.iq (بدون Claude، فوري).
 *
 * الواجهة: POST https://api.itp.iq/api/bus/tenders/get  {page, count}
 *   - الصفحات تبدي من 0 (page:1 يفوّت أحدث 1000 إعلان)، وأكبر count = 1000.
 *   - كثير مناقصات عنوانها عام («تجهيز وتنفيذ») والمحافظة بس باسم الجهة، فنبحث بكل الحقول.
 *
 *   itpOpen_('كركوك')        → المناقصات المفتوحة اللي بيها الكلمة
 *   tenderQuery_(text)        → إذا النص يسأل عن مناقصات محافظة: اسم المحافظة، وإلا null
 */

const ITP_API = 'https://api.itp.iq/api/bus/tenders/get';
const ITP_LINK = 'https://itp.iq/iraqi-tenders-prd/';
const ITP_PAGE = 1000;

// المحافظة ← الكلمات اللي تدل عليها
const GOVS = {
  'كركوك': ['كركوك'],
  'بغداد': ['بغداد'],
  'الأنبار': ['الانبار', 'الأنبار', 'الرمادي', 'الفلوجة'],
  'نينوى': ['نينوى', 'نينوي', 'الموصل'],
  'صلاح الدين': ['صلاح الدين', 'تكريت', 'سامراء', 'بيجي'],
  'البصرة': ['البصرة', 'البصره'],
  'أربيل': ['أربيل', 'اربيل'],
  'ديالى': ['ديالى', 'ديالي', 'بعقوبة'],
  'بابل': ['بابل', 'الحلة'],
  'كربلاء': ['كربلاء'],
  'النجف': ['النجف'],
  'واسط': ['واسط', 'الكوت'],
  'ذي قار': ['ذي قار', 'الناصرية'],
  'ميسان': ['ميسان', 'العمارة'],
  'المثنى': ['المثنى', 'السماوة'],
  'القادسية': ['القادسية', 'الديوانية'],
  'السليمانية': ['السليمانية'],
  'دهوك': ['دهوك']
};

/** «اريد مناقصات كركوك» → 'كركوك'. ماكو كلمة مناقصة أو محافظة → null. */
function tenderQuery_(text) {
  text = String(text || '');
  if (!/مناقص|دعو|اعلان|إعلان/.test(text)) return null;
  // «ادرس المناقصة…» أو «تعليماتها» طلب دراسة لـ Claude، مو قائمة
  if (/ادرس|دراسة|حلل|تحليل|تعليمات|شروط/.test(text)) return null;
  for (const gov in GOVS) {
    if (GOVS[gov].some(function (w) { return text.indexOf(w) >= 0; })) return gov;
  }
  return null;
}

function itpFetchAll_() {
  const req = function (page) {
    return {
      url: ITP_API, method: 'post', contentType: 'application/json', muteHttpExceptions: true,
      payload: JSON.stringify({ page: page, count: ITP_PAGE }),
      headers: { 'User-Agent': 'Mozilla/5.0' }
    };
  };
  const first = JSON.parse(UrlFetchApp.fetch(ITP_API, req(0)).getContentText());
  const total = Number(first.totalCount || 0);
  const pages = Math.ceil(total / ITP_PAGE);
  const rest = [];
  for (let p = 1; p < pages; p++) rest.push(req(p));
  const seen = {};
  [first].concat(UrlFetchApp.fetchAll(rest).map(function (r) { return JSON.parse(r.getContentText() || '{}'); }))
    .forEach(function (d) { (d.data || []).forEach(function (t) { seen[t.tenderId] = t; }); });
  return Object.keys(seen).map(function (k) { return seen[k]; });
}

function itpText_(t) {
  const o = t.organization || {};
  const po = o.parentOrganization || {};
  return [t.title, t.notes, t.documentPurchasePlace, o.name, po.name].join(' ');
}

/** المناقصات المفتوحة اللي بيها وحدة من الكلمات، مرتبة حسب الغلق. */
function itpOpen_(gov) {
  const words = GOVS[gov] || [gov];
  const now = Date.now();
  return itpFetchAll_().filter(function (t) {
    if (!t.closeDate || new Date(t.closeDate).getTime() <= now) return false;
    const txt = itpText_(t);
    return words.some(function (w) { return txt.indexOf(w) >= 0; });
  }).sort(function (a, b) { return new Date(a.closeDate) - new Date(b.closeDate); });
}

function itpLine_(t, i) {
  const close = Utilities.formatDate(new Date(t.closeDate), 'Asia/Baghdad', 'yyyy-MM-dd');
  const left = daysLeft_(close);
  const when = left === 0 ? '🔴 يغلق اليوم' : left <= 3 ? '🔴 باقي ' + left + ' يوم' : 'باقي ' + left + ' يوم';
  return (i + 1) + ') <b>' + escapeHtml_(String(t.title || '').trim()) + '</b>\n' +
    escapeHtml_(String((t.organization || {}).name || '').trim()) + (t.number ? ' · رقم ' + escapeHtml_(t.number) : '') +
    '\n💰 ' + fmtCost_(t.estimatedCost) + ' · 📅 ' + close + ' (' + when + ')' +
    (Number(t.documentPrice) ? ' · الوثائق ' + fmtCost_(t.documentPrice) : '') +
    '\n<a href="' + ITP_LINK + t.tenderId + '">فتح الإعلان</a>';
}

/** يجاوب المستخدم فوراً. يرجع false إذا المنصة ما ردت (فالطلب يبقى لـ Claude). */
function answerTenders_(user, gov, text) {
  let body;
  try {
    body = itpAnswer_(gov);
  } catch (e) {
    console.error(e);
    send_(user.chatId, '⚠️ المنصة ما ردت هسه. ' + (text ? 'الطلب يبقى عند Claude ويوصلك جوابه.' : 'جرّب بعد شوية.'));
    return false;
  }
  // زر «ادرسها» لأقرب 8 (بالترتيب نفسه): يسوي طلب دراسة لـ Claude
  const list = body.list || [];
  const kb = rows_(list.slice(0, 8).map(function (t, i) { return btn_('🔎 ادرس ' + (i + 1), 'it:' + t.tenderId); }), 4);
  const res = sendLong_(user.chatId, body.text, kb.length ? kb : null);
  if (!isOwner_(user.id)) watchLog_(user, '📊 سأل عن مناقصات ' + escapeHtml_(gov));
  return !!res.ok;
}

/** الجواب لمحافظة: {text (HTML), list}. */
function itpAnswer_(gov) {
  const list = itpOpen_(gov);
  if (!list.length) return { text: '📊 ماكو مناقصات مفتوحة بـ' + gov + ' على المنصة هسه.', list: [] };
  return {
    list: list,
    text: '📊 مناقصات ' + gov + ' المفتوحة على المنصة (' + list.length + '):\n\n' +
      list.slice(0, 25).map(itpLine_).join('\n\n') +
      (list.length > 25 ? '\n\n… وبعد ' + (list.length - 25) + ' بالمنصة.' : '') +
      '\n\nدوس «🔎 ادرس» حتى Claude يدرسها ويكلك ندخل لو لا.'
  };
}

/** زر «🔎 ادرس»: طلب دراسة مناقصة لـ Claude (المهمة اللي كل ساعة تدرسها وتدز الحكم). */
function studyTender_(user, tenderId) {
  if (!/^[0-9a-f-]{36}$/.test(tenderId)) return;
  const t = itpFetchAll_().filter(function (x) { return x.tenderId === tenderId; })[0];
  const title = t ? String(t.title || '').trim() + ' — ' + String((t.organization || {}).name || '').trim() : tenderId;
  const close = t && t.closeDate ? Utilities.formatDate(new Date(t.closeDate), 'Asia/Baghdad', 'yyyy-MM-dd') : '';
  const state = { flow: 'ask', step: 0, files: [], data: {
    text: 'ادرس المناقصة وكلي ندخل لو لا: ' + title + (close ? ' (تغلق ' + close + ')' : '') + ' ' + ITP_LINK + tenderId
  } };
  submit_(user, state);
}
