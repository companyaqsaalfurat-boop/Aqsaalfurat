// البحث والتصفح بالأرشيف (نفس Search.gs). منطق الكلمات هنا، وشغل الدرايف بالباب.
import { esc, btn, rows, normalize, arabicDigits } from './util.mjs';

export const ARCHIVE_FOLDER_ID = '18ypIMmqpsXTlMFNFN0LtX64V0ipAUXSY';
export const SEARCH_LIMIT = 8;
const BROWSE_FILE_LIMIT = 30;
const GENERIC_WORDS = ['دعوة', 'دعوه', 'مناقصة', 'مناقصه', 'ملف', 'ملفات'];
export const BROWSE_HIDDEN = /^(97|98|99|09)_/;
const FILLER_WORDS = ['دزلي', 'دزني', 'دز', 'ارسلي', 'أرسلي', 'ارسل', 'جيبلي', 'جيب', 'طلعلي', 'شوفلي', 'دورلي', 'دوّرلي', 'ابي', 'أبي',
  'اريد', 'أريد', 'ممكن', 'رجاء', 'لو', 'سمحت', 'ملف', 'الملف', 'ملفات', 'الملفات', 'من', 'عن', 'مال', 'مالت', 'مالة', 'الارشيف', 'الأرشيف',
  'بالارشيف', 'بالأرشيف', 'الدرايف', 'بالدرايف', 'كل', 'نسخة', 'نسخه'];

export function searchWords(text) {
  const all = arabicDigits(text).replace(/_/g, ' ').replace(/[؟?،,.!]/g, ' ').split(/\s+/)
    .filter(w => w.length > 1 || /^\d$/.test(w));
  const useful = all.filter(w => FILLER_WORDS.indexOf(w) < 0);
  return (useful.length ? useful : all).slice(0, 5);
}

/** الكلمات، وبعدها «مناقصة» بدل «دعوة» وبالعكس، وبعدها «LMD-16» بدل «دعوة 16». */
export function searchVariants(words) {
  const variants = [words];
  const isGeneric = w => GENERIC_WORDS.indexOf(w) >= 0;
  if (words.some(isGeneric)) {
    variants.push(words.map(w => (w === 'مناقصة' || w === 'مناقصه') ? 'دعوة' : (w === 'دعوة' || w === 'دعوه') ? 'مناقصة' : w));
    const num = words.filter(w => /^\d{1,3}$/.test(w))[0];
    if (num) variants.push(['LMD-' + (num.length === 1 ? '0' + num : num)].concat(words.filter(w => w !== num && !isGeneric(w))));
  }
  return variants;
}

/** المجلدات اللي اسمها فيه كل الكلمات. الأرقام لازم رقم كامل. */
export function searchFolders(words, folders) {
  const keys = words.filter(w => GENERIC_WORDS.indexOf(w) < 0).map(normalize);
  if (!keys.length) return [];
  return folders.filter(f => {
    if (!f.name || BROWSE_HIDDEN.test(f.name)) return false;
    const name = normalize(f.name);
    return keys.every(k => /^\d+$/.test(k) ? new RegExp('(^|\\D)0*' + k + '(\\D|$)').test(name) : name.indexOf(k) >= 0);
  }).slice(0, 4);
}

export function titleScore(name, variants) {
  const n = normalize(name);
  return Math.max.apply(null, variants.map(v => {
    const hits = v.filter(w => n.indexOf(normalize(w)) >= 0).length;
    return hits === v.length ? 100 : hits;
  }));
}

export async function searchArchive(b, text) {
  const words = searchWords(text);
  if (!words.length) return { files: [], folders: [] };
  const folders = await b.drive.folders();
  const variants = searchVariants(words);
  // الباب يرجّع لكل صيغة لحد SEARCH_LIMIT من الأرشيف بس، بالترتيب، بدون تكرار
  const out = await b.drive.search(variants, SEARCH_LIMIT);
  out.forEach(f => { f.score = titleScore(f.name, variants); });
  out.sort((a, c) => c.score - a.score);
  return { files: out.slice(0, SEARCH_LIMIT), folders: searchFolders(words, folders) };
}

export function shortName(name) {
  const s = String(name).replace(/_/g, ' ');
  return s.length > 40 ? s.slice(0, 38) + '…' : s;
}

export async function runSearch(b, user, text) {
  const found = await searchArchive(b, text);
  const again = [[btn('🔍 بحث ثاني', 'menu:search'), btn('📂 تصفح الأرشيف', 'menu:browse')], [btn('🙋 اطلبه من Claude', 'loose:ask')]];
  await b.kv.setState(user.chatId, { flow: 'loose', step: 0, data: { text }, files: [] });
  if (!found.files.length && !found.folders.length) {
    return b.tg.send(user.chatId, '🔍 ما لكيت شي بـ «' + esc(text) + '».\nجرّب كلمة ثانية، أو تصفح الأرشيف، أو اطلبه من Claude.', again);
  }
  const lines = [];
  if (found.folders.length) {
    lines.push('📂 مجلدات:');
    found.folders.forEach(f => lines.push('• ' + esc(f.name.replace(/_/g, ' '))));
  }
  if (found.files.length) {
    lines.push((found.folders.length ? '\n' : '') + '📄 لكيت ' + found.files.length + (found.files.length === SEARCH_LIMIT ? '+' : '') + ' ملف:');
    found.files.forEach((f, i) => lines.push((i + 1) + '. ' + esc(f.name) + (f.folder ? '\n    📁 ' + esc(f.folder.replace(/_/g, ' ')) : '')));
  }
  const folderButtons = found.folders.map(f => [btn('📂 ' + shortName(f.name), 'fd:' + f.id)]);
  const fileButtons = rows(found.files.map((f, i) => btn('📄 ' + (i + 1), 'sf:' + f.id)), 4);
  return b.tg.send(user.chatId, lines.join('\n') + '\n\nدوس رقم الملف حتى أدزه، أو المجلد حتى تشوف اللي بيه.', folderButtons.concat(fileButtons, again));
}

export async function browseFolder(b, user, folderId) {
  const folders = await b.drive.folders();
  const me = folders.filter(f => f.id === folderId)[0];
  if (!me) return b.tg.send(user.chatId, '⛔ هذا المجلد مو بالأرشيف.');
  const subs = folders.filter(f => f.parent === folderId && !BROWSE_HIDDEN.test(f.name)).sort((a, c) => a.name.localeCompare(c.name));
  const files = (await b.drive.ls(folderId, 200)).slice().sort((a, c) => a.name.localeCompare(c.name));
  const shown = files.slice(0, BROWSE_FILE_LIMIT);
  const lines = [me.name ? '📂 <b>' + esc(me.name.replace(/_/g, ' ')) + '</b>' : '📂 <b>أرشيف الشركة</b>'];
  if (!subs.length && !files.length) lines.push('المجلد فارغ.');
  shown.forEach((f, i) => lines.push((i + 1) + '. ' + esc(f.name)));
  if (files.length > shown.length) lines.push('… و' + (files.length - shown.length) + ' ملف ثاني. دوّر عليهم بالبحث.');
  const kb = subs.map(f => [btn('📂 ' + shortName(f.name), 'fd:' + f.id)]).concat(rows(shown.map((f, i) => btn('📄 ' + (i + 1), 'sf:' + f.id)), 5));
  const nav = [];
  if (me.parent) nav.push(btn('⬆️ رجوع', 'fd:' + me.parent));
  nav.push(btn('🔍 بحث', 'menu:search'));
  kb.push(nav);
  let text = lines.join('\n');
  if (text.length > 4000) text = text.slice(0, 3990) + '\n…';
  return b.tg.send(user.chatId, text, kb);
}

/** يدز ملف من نتائج البحث (بس إذا هو داخل الأرشيف؛ الباب يفحص). */
export async function sendFoundFile(b, user, fileId) {
  let file;
  try { file = await b.drive.get(fileId, { scope: 'archive', max: 45 * 1024 * 1024 }); }
  catch (e) { return b.tg.send(user.chatId, /archive|الأرشيف/.test(e.message) ? '⛔ هذا الملف مو بالأرشيف.' : 'الملف مو موجود.'); }
  if (file.tooBig) return b.tg.send(user.chatId, '📄 ' + esc(file.name) + ' أكبر من حد تلغرام، افتحه من هنا:\n' + file.url);
  const kb = b.isOwner(user.id) ? [[btn('🖨️ اطبعه بالمكتب', 'pf:' + fileId)]] : null;
  const res = await b.tg.sendDocument(user.chatId, file, file.name, kb);
  if (!res.ok) await b.tg.send(user.chatId, '📄 ما كدرت أدزه كملف، افتحه من هنا:\n' + file.url);
}
