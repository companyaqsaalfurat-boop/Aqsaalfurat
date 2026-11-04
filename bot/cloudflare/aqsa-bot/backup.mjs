// بطاقة D 8: نسخة احتياط أسبوعية لجداول D1 المهمة → JSON بالدرايف (99_قديم_ومكرر/نسخ D1) عبر باب الدرايف.
// قائمة ثابتة: ماكو جداول جلسات ولا nonces ولا مفاتيح. الجدول اللي مو موجود (بطاقة بعدها ما اندمجت) ينترك.
import { todayText, nowText } from './util.mjs';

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
      const r = await db.prepare('SELECT * FROM ' + name + ' LIMIT ' + ROW_LIMIT).all();
      tables[name] = r.results || [];
    } catch (e) {
      missing.push(name);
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
  await env.OFFICE_KV.put('bot:backup_day', day, { expirationTtl: 8 * 86400 });
  const data = await exportD1(env);
  const res = await drive.call('backup', { name: 'نسخة D1 ' + day + '.json', json: JSON.stringify(data) });
  return { id: res.id, rows: Object.keys(data.tables).reduce((n, k) => n + data.tables[k].length, 0), missing: data.missing };
}
