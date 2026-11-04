// مدخل البوت للوسيط (worker.js). كله ورا العلم BOT_IN_WORKER: مطفي = الوسيط يحوّل لـ Apps Script مثل قبل.
import { createBot, handleUpdate } from './bot.mjs';
import { handleApi } from './api.mjs';
import { dailyTenderBrief } from './tenders.mjs';
import { kvStore, requestStore } from './store.mjs';
import { todayText } from './util.mjs';
import { backupDue, weeklyBackup } from './backup.mjs';
import { driveGate } from './drive.mjs';

export function botInWorker(env) { return env.BOT_IN_WORKER === '1'; }

/** تحديث تلغرام (بعد ما الوسيط مسك pcpr/off:status/lvok/pcok). */
export async function handleBotUpdate(env, update, deps) {
  if (!update || typeof update !== 'object') return;
  const kv = kvStore(env);
  if (update.update_id && await kv.isDuplicate(update.update_id)) return;
  const b = await createBot(env, deps);
  await handleUpdate(b, update);
}

function sameKey(a, c) {
  if (typeof a !== 'string' || typeof c !== 'string' || !a || a.length !== c.length) return false;
  let x = 0;
  for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ c.charCodeAt(i);
  return x === 0;
}
const out = (obj, status) => new Response(JSON.stringify(obj), { status: status || 200, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });

/** POST /bot/api: نفس عقد Apps Script (api_key بالجسم). يرد {ok:true,...} أو {ok:false,error}. */
export async function botApiRoute(request, env, deps) {
  if (request.method !== 'POST') return out({ ok: false, error: 'POST only' }, 405);
  if (!botInWorker(env)) return out({ ok: false, error: 'BOT_IN_WORKER_OFF' }, 503);
  let d;
  try { d = await request.json(); } catch (e) { return out({ ok: false, error: 'bad json' }, 400); }
  if (!d || !env.API_KEY || !sameKey(String(d.api_key || request.headers.get('X-Bot-Key') || ''), env.API_KEY)) return out({ ok: false, error: 'unauthorized' }, 401);
  try {
    const b = await createBot(env, deps);
    return out(Object.assign({ ok: true }, await handleApi(b, d)));
  } catch (e) {
    return out({ ok: false, error: String(e && e.message || e) });
  }
}

/** cron كل 5 دقايق: النشرة الصباحية مرة وحدة باليوم بين 7:50 و8:20 بغداد، ونسخة D1 الجمعة 3 الصبح. */
export async function botCron(env, deps, now) {
  if (!botInWorker(env) || !env.OFFICE_KV) return null;
  const ms = now || Date.now();
  if (backupDue(ms)) {
    try { return { backup: await weeklyBackup(env, driveGate(env), ms) }; }
    catch (e) { console.log('d1 backup failed', e && e.message); if (env.TG_TOKEN && env.OWNER_ID) await notifyOwner(env, '⚠️ نسخة D1 الأسبوعية فشلت: ' + (e && e.message)); return null; }
  }
  const bg = new Date(ms + 3 * 3600 * 1000);
  const mins = bg.getUTCHours() * 60 + bg.getUTCMinutes();
  // تنظيف «مؤقت» (طلبات انقطعت بالنص) مرة باليوم 4 الصبح، بدل مشغّل cleanTemp بـ Apps Script
  if (bg.getUTCHours() === 4 && await env.OFFICE_KV.get('bot:clean_day') !== todayText(ms)) {
    await env.OFFICE_KV.put('bot:clean_day', todayText(ms), { expirationTtl: 3 * 86400 });
    try { return { clean: await driveGate(env).call('clean_temp') }; } catch (e) { console.log('clean temp', e && e.message); return null; }
  }
  if (mins < 7 * 60 + 50 || mins > 8 * 60 + 20) return null;
  const day = todayText(ms);
  if (await env.OFFICE_KV.get('bot:brief_day') === day) return null;
  await env.OFFICE_KV.put('bot:brief_day', day, { expirationTtl: 3 * 86400 });
  const b = await createBot(env, deps);
  return dailyTenderBrief(b);
}

/** رقم المدير (للتنبيهات اللي كانت تمر بـ notify مال Apps Script). */
export async function botManagerId(env) { return (await kvStore(env).cfg()).manager; }

/** آخر الطلبات لصفحة المكتب (/office/data?what=requests) من D1. */
export async function botRecentRequests(env, limit) { return requestStore(env).latest(limit || 60); }

async function notifyOwner(env, text) {
  try {
    await fetch('https://api.telegram.org/bot' + env.TG_TOKEN + '/sendMessage', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: String(env.OWNER_ID), text: String(text).slice(0, 4000) }) });
  } catch (e) { /* تجاهل */ }
}
