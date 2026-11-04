// أدوات صغيرة للبوت (نفس دوال Apps Script: escapeHtml_ btn_ rows_ now_ normalize_ ...).
export function esc(s) {
  return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
export function btn(text, data) { return { text, callback_data: data }; }
export function rows(buttons, perRow) {
  const out = [];
  for (let i = 0; i < buttons.length; i += perRow) out.push(buttons.slice(i, i + perRow));
  return out;
}
// بغداد UTC+3 طول السنة
const bgIso = (ms = Date.now()) => new Date(ms + 3 * 3600 * 1000).toISOString();
export function nowText(ms) { const d = bgIso(ms); return d.slice(0, 10) + ' ' + d.slice(11, 16); }
export function todayText(ms) { return bgIso(ms).slice(0, 10); }
export function dayCode(ms) { const d = bgIso(ms); return d.slice(2, 4) + d.slice(5, 7) + d.slice(8, 10); }
export function arabicDigits(s) { return String(s || '').replace(/[٠-٩]/g, ch => String('٠١٢٣٤٥٦٧٨٩'.indexOf(ch))); }
/** يوحّد الكتابة: أرقام هندية، همزات، تاء مربوطة، و_ تصير مسافة. */
export function normalize(s) {
  return arabicDigits(s).replace(/_/g, ' ').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').toLowerCase();
}
/** عدد الأيام لحد الغلق (بتوقيت بغداد). null إذا التاريخ مو yyyy-MM-dd. */
export function daysLeft(closing, ms) {
  const m = String(closing || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  const t = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const n = todayText(ms).split('-').map(Number);
  return Math.round((t - Date.UTC(n[0], n[1] - 1, n[2])) / 86400000);
}
export function bytesToB64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
export function b64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
export function uniq(list) { return list.map(String).filter((t, i, a) => t && a.indexOf(t) === i); }
