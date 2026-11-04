// بطاقة D 8: نسخة احتياط أسبوعية لجداول D1 المهمة → JSON بالدرايف (99_قديم_ومكرر/نسخ D1) عبر باب الدرايف.
// قائمة ثابتة: ماكو جداول جلسات ولا nonces ولا مفاتيح. الجدول اللي مو موجود (بطاقة بعدها ما اندمجت) ينترك.
import { todayText, nowText } from './util.mjs';
import { sealD1Backup } from '../r1-backup-integrity.mjs';

export const BACKUP_TABLES = ['aqsa_bot_requests', 'aqsa_bot_request_files', 'aqsa_decisions', 'aqsa_tender_costs', 'aqex_budget', 'aqex_usage',
  'aqsa_outgoing_counter', 'aqsa_outgoing_log', 'aqsa_tender_register', 'aqsa_tender_events', 'aqsa_expiries'];
const ROW_LIMIT = 20000;

export async function exportD1(env) {
  const db = env.AQSA_LIVE_DB;
  if (!db) throw new Error('AQSA_LIVE_DB مو مربوط');
  const tables = {};
  const missing = [];
  for (const name of BACKUP_TABLES) {
    try {
      const r = await db.prepare('SELECT * FROM ' + name + ' LIMIT ' + (ROW_LIMIT + 1)).all();
      const rows = r.results || [];
      // An incomplete backup must not be reported as successful.
      if (rows.length > ROW_LIMIT) throw new Error('BACKUP_ROW_LIMIT_EXCEEDED: ' + name);
      tables[name] = rows;
    } catch (e) {
      // Tables from later migration cards are optional; an inaccessible D1 is not.
      if (/no such table(?:\s|:|$)/i.test(String(e?.message || e))) missing.push(name);
      else throw e;
    }
  }
  return { at: nowText(), tables, missing };
}

/** الجمعة بين 3:00 و3:30 الصبح بغداد، مرة وحدة بالأسبوع. */
export function backupDue(ms) {
  const bg = new Date(ms + 3 * 3600 * 1000);
  return bg.getUTCDay() === 5 && bg.getUTCHours() === 3 && bg.getUTCMinutes() < 30;
}

export async function weeklyBackup(env, drive, ms) {
  const day = todayText(ms);
  if (await env.OFFICE_KV.get('bot:backup_day') === day) return null;
  const data = await sealD1Backup(await exportD1(env), BACKUP_TABLES);
  const res = await drive.call('backup', { name: 'نسخة D1 ' + day + '.json', json: JSON.stringify(data) });
  if (!res?.id) throw new Error('BACKUP_UNCONFIRMED');
  // Set the day marker only after Drive confirms a stored file, so a failed job can retry.
  // KV cannot provide cross-request exactly-once semantics: concurrent cron invocations
  // can create duplicate dated backups, but never silently suppress a failed upload.
  await env.OFFICE_KV.put('bot:backup_day', day, { expirationTtl: 8 * 86400 });
  return { id: res.id, rows: data.integrity.total_rows, missing: data.missing, sha256: data.integrity.sha256 };
}
