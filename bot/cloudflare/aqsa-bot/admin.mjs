// أوامر صاحب البوت (نفس Admin.gs): /admin /add /remove /manager /watch /unwatch /say. الإعدادات بـ KV bot:cfg.
import { esc } from './util.mjs';

export async function showAdmin(b, user) {
  if (!b.isOwner(user.id)) return b.showMenu(user.chatId, '⛔ هذا لصاحب البوت بس.');
  const counts = await b.store.counts();
  const queue = counts.map(c => c.status + ': ' + c.n).join(' · ') || 'فارغ';
  const staff = b.cfg.allowed;
  return b.showMenu(user.chatId, [
    '👑 <b>لوحة صاحب البوت</b>',
    '👔 المدير: <code>' + esc(b.cfg.manager || 'غير محدد') + '</code>',
    '👥 الموظفين (' + staff.length + '): ' + (staff.map(s => '<code>' + esc(s) + '</code>').join('، ') || 'لا يوجد'),
    '👁️ المراقبين: ' + (b.cfg.watch.map(s => '<code>' + esc(s) + '</code>').join('، ') || 'بس إنت'),
    '📋 الطابور: ' + esc(queue),
    '',
    '<b>الأوامر:</b>',
    '/add 123 — إضافة موظف',
    '/remove 123 — شيل موظف',
    '/manager 123 — تغيير المدير',
    '/watch 123 · /unwatch 123 — المراقبين',
    '/say نص — رسالة للكل'
  ].join('\n'));
}

/** true إذا الرسالة أمر صاحب البوت وانعالجت. */
export async function handleOwnerCommand(b, user, text) {
  const m = text.match(/^\/(admin|add|remove|manager|watch|unwatch|say)(?:@\w+)?(?:\s+([\s\S]+))?$/);
  if (!m) return false;
  const cmd = m[1];
  const arg = (m[2] || '').trim();
  const id = arg.replace(/[^\d-]/g, '');
  const c = b.cfg;

  if (cmd === 'admin') { await showAdmin(b, user); return true; }
  if (cmd === 'say') {
    if (!arg) { await b.tg.send(user.chatId, 'اكتب الرسالة بعد الأمر: /say النص'); return true; }
    const targets = c.allowed.concat([c.manager]).filter((t, i, a) => t && t !== user.id && a.indexOf(t) === i);
    for (const t of targets) await b.tg.send(t, '📢 ' + esc(arg));
    await b.tg.send(user.chatId, '📢 انرسلت لـ ' + targets.length + ' شخص.');
    return true;
  }
  if (!id) { await b.tg.send(user.chatId, 'اكتب المعرّف بعد الأمر، مثال: /' + cmd + ' 123456789'); return true; }
  if (id === user.id) { await b.tg.send(user.chatId, 'هذا معرّفك إنت، صلاحيتك أعلى من الكل أصلاً 👑'); return true; }

  switch (cmd) {
    case 'add':
      c.allowed = c.allowed.concat([id]);
      await b.kv.saveCfg(c);
      await b.tg.send(user.chatId, '✅ انضاف الموظف <code>' + id + '</code>');
      await b.tg.send(id, '✅ صار عندك وصول لبوت أقصى الفرات. اكتب /start');
      break;
    case 'remove':
      c.allowed = c.allowed.filter(x => x !== id);
      c.watch = c.watch.filter(x => x !== id);
      await b.kv.saveCfg(c);
      await b.kv.clearState(id);
      await b.tg.send(user.chatId, '🗑️ انشال <code>' + id + '</code>' + (id === c.manager ? '\n⚠️ هذا المدير، وبعده مدير. غيّره بـ /manager' : ''));
      break;
    case 'manager':
      c.manager = id;
      await b.kv.saveCfg(c);
      await b.tg.send(user.chatId, '👔 صار المدير <code>' + id + '</code>');
      await b.tg.send(id, '👔 صرت مدير ببوت أقصى الفرات: توصلك الطلبات وأزرار الطباعة. اكتب /start');
      break;
    case 'watch':
      c.watch = c.watch.concat([id]);
      await b.kv.saveCfg(c);
      await b.tg.send(user.chatId, '👁️ صار مراقب <code>' + id + '</code>');
      break;
    case 'unwatch':
      c.watch = c.watch.filter(x => x !== id);
      await b.kv.saveCfg(c);
      await b.tg.send(user.chatId, '👁️ انشال من المراقبين <code>' + id + '</code>');
      break;
  }
  return true;
}
