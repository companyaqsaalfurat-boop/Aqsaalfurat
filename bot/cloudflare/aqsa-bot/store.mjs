// طابور الطلبات بـ D1 (aqsa_executor_005) + حالة المحادثة والإعدادات بـ KV.
import { nowText, dayCode, uniq } from './util.mjs';

export const STATUS = {
  NEW: 'جديد', WORKING: 'قيد العمل', READY: 'جاهز', WAITING_MANAGER: 'بانتظار موافقة المدير',
  APPROVED: 'موافق عليه', PRINTED: 'مطبوع', REJECTED: 'مرجّع للتعديل', CANCELLED: 'ملغي'
};
const COLS = ['id', 'created', 'type', 'chat_id', 'requester', 'company', 'number', 'entity', 'closing', 'price', 'reason', 'notes',
  'folder_id', 'results_folder_id', 'status', 'status_note', 'updated'];
const SELECT = 'SELECT ' + COLS.join(',') + ' FROM aqsa_bot_requests';
const STATE_TTL = 2 * 24 * 3600;

function row(r) {
  if (!r) return null;
  const o = {};
  COLS.forEach(c => { o[c] = r[c] == null ? '' : r[c]; });
  o.chat_id = String(o.chat_id);
  return o;
}

export function requestStore(env) {
  const db = env.AQSA_LIVE_DB;
  const need = () => { if (!db) throw new Error('قاعدة الطلبات (AQSA_LIVE_DB) مو مربوطة'); };
  return {
    /** رقم جديد مثل القديم: R<yyMMdd>-<آخر 3 أرقام من عداد عام>. التعارض يعيد المحاولة. */
    async create(req) {
      need();
      for (let i = 0; i < 6; i++) {
        const top = await db.prepare('SELECT COALESCE(MAX(seq),0) AS n FROM aqsa_bot_requests').first();
        const seq = Number(top && top.n || 0) + 1;
        const day = dayCode();
        const id = 'R' + day + '-' + ('000' + seq).slice(-3);
        const now = nowText();
        try {
          await db.prepare('INSERT INTO aqsa_bot_requests(id,created,type,chat_id,requester,company,number,entity,closing,price,reason,notes,' +
            'folder_id,results_folder_id,status,status_note,updated,day,seq,source) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
            .bind(id, now, req.type, String(req.chat_id), req.requester || '', req.company || '', req.number || '', req.entity || '',
              req.closing || '', req.price || '', req.reason || '', req.notes || '', req.folder_id || '', req.results_folder_id || '',
              STATUS.NEW, '', now, day, seq, 'worker').run();
          return Object.assign({}, req, { id, created: now, status: STATUS.NEW, status_note: '', updated: now });
        } catch (e) {
          if (!/UNIQUE|constraint/i.test(String(e && e.message))) throw e;
        }
      }
      throw new Error('ما كدرت أحجز رقم طلب، جرّب مرة ثانية');
    },
    async setFolders(id, folderId, resultsId) {
      need();
      await db.prepare('UPDATE aqsa_bot_requests SET folder_id=?, results_folder_id=? WHERE id=?').bind(folderId, resultsId, id).run();
    },
    async find(id) { need(); return row(await db.prepare(SELECT + ' WHERE id=?').bind(String(id)).first()); },
    /** status undefined/'' = الكل. بالترتيب القديم (أقدم أول). */
    async list(status) {
      need();
      const q = status ? db.prepare(SELECT + ' WHERE status=? ORDER BY seq').bind(status) : db.prepare(SELECT + ' ORDER BY seq');
      return ((await q.all()).results || []).map(row);
    },
    async mine(chatId, limit) {
      need();
      const r = await db.prepare(SELECT + ' WHERE chat_id=? ORDER BY seq DESC LIMIT ?').bind(String(chatId), limit).all();
      return (r.results || []).map(row);
    },
    async latest(limit) {
      need();
      return ((await db.prepare(SELECT + ' ORDER BY seq DESC LIMIT ?').bind(limit).all()).results || []).map(row);
    },
    async counts() {
      need();
      const r = await db.prepare('SELECT status, COUNT(*) AS n FROM aqsa_bot_requests GROUP BY status ORDER BY MIN(seq)').all();
      return (r.results || []).map(x => ({ status: x.status, n: Number(x.n) }));
    },
    async updateStatus(id, status, note) {
      need();
      const now = nowText();
      const res = await db.prepare('UPDATE aqsa_bot_requests SET status=?, status_note=?, updated=? WHERE id=?').bind(status, note || '', now, String(id)).run();
      if (!res.meta || !res.meta.changes) throw new Error('الطلب غير موجود: ' + id);
      return this.find(id);
    },
    async addFiles(id, kind, files) {
      need();
      if (!files.length) return;
      const now = nowText();
      await db.batch(files.map(f => db.prepare('INSERT OR REPLACE INTO aqsa_bot_request_files(request_id,kind,drive_id,name,mime,size,url,added_at) VALUES(?,?,?,?,?,?,?,?)')
        .bind(id, kind, f.id, f.name || '', f.mime || 'application/octet-stream', Number(f.size || 0), f.url || '', now)));
    },
    async files(id, kind) {
      need();
      const r = await db.prepare('SELECT drive_id AS id, name, mime, size, url FROM aqsa_bot_request_files WHERE request_id=? AND kind=? ORDER BY added_at, name')
        .bind(String(id), kind).all();
      return r.results || [];
    }
  };
}

// ---------- KV: الحالة والإعدادات ----------

export function kvStore(env) {
  const kv = env.OFFICE_KV;
  const need = () => { if (!kv) throw new Error('OFFICE_KV مو مربوط'); };
  const ids = s => uniq(String(s || '').split(',').map(x => x.trim()));
  return {
    async getState(chat) { need(); const raw = await kv.get('bot:state:' + chat); return raw ? JSON.parse(raw) : null; },
    async setState(chat, state) { need(); await kv.put('bot:state:' + chat, JSON.stringify(state), { expirationTtl: STATE_TTL }); },
    async clearState(chat) { need(); await kv.delete('bot:state:' + chat); },
    /** تلغرام ممكن يعيد نفس التحديث، فنتجاهل المكرر 6 ساعات. */
    async isDuplicate(updateId) {
      need();
      const key = 'bot:upd:' + updateId;
      if (await kv.get(key)) return true;
      await kv.put(key, '1', { expirationTtl: 21600 });
      return false;
    },
    /** الموظفين والمدير والمراقبين: KV bot:cfg، وأول مرة من متغيرات BOT_ALLOWED_IDS BOT_MANAGER_ID BOT_WATCH_IDS. */
    async cfg() {
      need();
      const raw = await kv.get('bot:cfg');
      if (raw) { const c = JSON.parse(raw); return { allowed: uniq(c.allowed || []), manager: String(c.manager || ''), watch: uniq(c.watch || []) }; }
      return { allowed: ids(env.BOT_ALLOWED_IDS), manager: String(env.BOT_MANAGER_ID || ''), watch: ids(env.BOT_WATCH_IDS) };
    },
    async saveCfg(c) { need(); await kv.put('bot:cfg', JSON.stringify({ allowed: uniq(c.allowed), manager: String(c.manager || ''), watch: uniq(c.watch) })); },
    async getJson(key, fallback) { need(); const raw = await kv.get(key); return raw ? JSON.parse(raw) : fallback; },
    async putJson(key, value) { need(); await kv.put(key, JSON.stringify(value)); }
  };
}
