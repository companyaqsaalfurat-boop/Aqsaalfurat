// باب الدرايف: Apps Script الصغير (bot/apps-script-drive/) يسوي شغل الدرايف بس. كل الإرسال لتلغرام من الوسيط.
import { b64ToBytes, bytesToB64 } from './util.mjs';

const FOLDERS_TTL = 6 * 3600; // نفس كاش archive_folders2 بـ Apps Script

export function driveGate(env) {
  async function call(action, data) {
    // الباب بنفس مشروع Apps Script القديم، فالافتراضي GAS_URL. DRIVE_GATE_URL إذا انفصل بمشروع لحاله.
    const url = env.DRIVE_GATE_URL || env.GAS_URL;
    if (!url || !env.API_KEY) throw new Error('باب الدرايف مو مضبوط (DRIVE_GATE_URL)');
    let body;
    try {
      // Apps Script يرد بتحويل 302 لصفحة النتيجة؛ fetch يتبعه
      const r = await fetch(url, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(Object.assign({}, data || {}, { action, api_key: env.API_KEY }))
      });
      body = JSON.parse(await r.text());
    } catch (e) {
      throw new Error('باب الدرايف ما رد');
    }
    if (!body || !body.ok) throw new Error(String((body && body.error) || 'باب الدرايف رفض'));
    return body;
  }
  return {
    call,
    /** كل مجلدات الأرشيف [{id,name,parent}]، تنحفظ 6 ساعات. */
    async folders() {
      const kv = env.OFFICE_KV;
      const hit = kv && await kv.get('bot:folders');
      if (hit) return JSON.parse(hit);
      const res = await call('folders');
      if (kv) await kv.put('bot:folders', JSON.stringify(res.folders), { expirationTtl: FOLDERS_TTL });
      return res.folders;
    },
    async search(variants, limit) { return (await call('search', { variants, limit })).files; },
    async ls(folder, limit) { return (await call('ls', { folder, limit })).files; },
    /** ملف من الأرشيف أو الطلبات: {name, mime, size, url, bytes} أو {tooBig:true}. pdf = ملفات Google تتحول PDF. */
    async get(file, opts) {
      const res = await call('get', Object.assign({ file }, opts || {}));
      const out = { id: file, name: res.name, mime: res.mime, size: res.size, url: res.url, tooBig: !!res.too_big, inArchive: !!res.in_archive };
      if (res.b64) out.bytes = b64ToBytes(res.b64);
      return out;
    },
    /** ملف بالاسم بالدرايف كله («طلب مناقصة.xlsx») ويه بايتاته، أو null. */
    async byName(name, max) {
      const res = await call('byname', { name, max });
      if (!res.found) return null;
      return { id: res.id, name: res.name, mime: res.mime, size: res.size, url: res.url, tooBig: !!res.too_big, bytes: res.b64 ? b64ToBytes(res.b64) : null };
    },
    /** يرفع ملف: where = temp | receipts | backup | {folder}. */
    async put(where, file) {
      const res = await call('put', { where, name: file.name, mime: file.mime || 'application/octet-stream', b64: bytesToB64(file.bytes) });
      return { id: res.id, name: res.name, url: res.url, size: res.size, mime: res.mime };
    },
    async makeRequest(req, files) { return call('mkreq', { req, files }); },
    async trashTemp(files) { return call('trash_temp', { files }); },
    async receipt(row) { return call('receipt', row); }
  };
}
