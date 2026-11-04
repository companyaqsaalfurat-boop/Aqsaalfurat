// أوامر bridge.py بالوسيط (نفس Api.gs بنفس المدخلات والمخرجات). POST /bot/api {api_key, action, ...}.
import { esc, btn, b64ToBytes } from './util.mjs';
import { STATUS } from './store.mjs';
import { mustFind, sendDriveFiles } from './bot.mjs';
import { syncTenders, listTenders, pushBrief } from './tenders.mjs';

export async function handleApi(b, d) {
  switch (d.action) {
    case 'list':
      return { requests: await b.store.list(d.status === undefined ? STATUS.NEW : d.status) };

    case 'files': {
      const req = await mustFind(b, d.id);
      return { request: req, files: (await b.store.files(req.id, 'attachment')).map(f => ({ id: f.id, name: f.name, mime: f.mime, size: f.size, url: f.url })) };
    }

    case 'update': {
      const req = await b.store.updateStatus(d.id, d.status, d.note);
      if (d.notify) await b.tg.send(req.chat_id, 'ℹ️ ' + esc(d.id) + ': ' + esc(d.status) + (d.note ? '\n' + esc(d.note) : ''));
      return { request: req };
    }

    case 'upload': {
      const req = await mustFind(b, d.id);
      if (!req.results_folder_id) throw new Error('الطلب ماله مجلد نتائج: ' + d.id);
      const file = await b.drive.put({ folder: req.results_folder_id }, { name: d.name, mime: d.mime || 'application/octet-stream', bytes: b64ToBytes(d.b64 || '') });
      await b.store.addFiles(req.id, 'result', [{ id: file.id, name: file.name || d.name, mime: d.mime || file.mime, size: file.size, url: file.url }]);
      return { file_id: file.id, url: file.url };
    }

    case 'deliver': {
      const req = await mustFind(b, d.id);
      const ids = await b.store.files(req.id, 'result');
      if (!ids.length) throw new Error('ماكو ملفات بمجلد النتائج');
      // نجيب كل ملف مرة وحدة وندزه لكل واحد
      const files = [];
      for (const f of ids) {
        try { files.push(await b.drive.get(f.id, { scope: 'any', max: 45 * 1024 * 1024 })); }
        catch (e) { files.push({ id: f.id, name: f.name, url: f.url, tooBig: true }); }
      }
      await b.tg.send(req.chat_id, '📦 <b>' + req.id + '</b> جاهز\n' + esc(d.message || ''));
      await sendDriveFiles(b, req.chat_id, files);
      const mgr = b.cfg.manager;
      const buttons = [[btn('✅ اطبعه', 'mgr:ok:' + req.id), btn('↩️ رجّعه للتعديل', 'mgr:no:' + req.id)]];
      if (d.to_manager && mgr) {
        if (mgr !== req.chat_id) await sendDriveFiles(b, mgr, files);
        await b.tg.send(mgr, '👆 <b>' + req.id + '</b> ' + esc(req.type + ' ' + (req.company || '') + ' ' + (req.number || '')) +
          '\n' + esc(d.message || '') + '\nإذا عاجبك دوس اطبعه.', buttons);
        const owner = String(b.env.OWNER_ID || '');
        if (owner && owner !== mgr && owner !== req.chat_id) {
          await sendDriveFiles(b, owner, files);
          await b.tg.send(owner, '👑 نسخة لك: <b>' + req.id + '</b> بانتظار موافقة المدير.\n' + esc(d.message || ''), buttons);
        }
        await b.store.updateStatus(req.id, STATUS.WAITING_MANAGER, '');
      } else {
        await b.store.updateStatus(req.id, STATUS.READY, '');
      }
      return { sent: ids.length };
    }

    case 'notify': {
      let targets;
      if (d.target === 'manager') targets = [b.cfg.manager];
      else if (d.target === 'all') targets = b.cfg.allowed.concat([b.cfg.manager]);
      else targets = [String(d.target)];
      targets = targets.filter((t, i, a) => t && a.indexOf(t) === i);
      for (const t of targets) await b.tg.send(t, d.text);
      return { sent: targets.length };
    }

    case 'sendfile': {
      const to = { manager: b.cfg.manager, owner: String(b.env.OWNER_ID || '') }[d.target];
      if (!to) throw new Error('sendfile للمدير أو صاحب البوت بس');
      const res = await b.tg.sendDocument(to, { name: d.name, mime: d.mime || 'application/octet-stream', bytes: b64ToBytes(d.b64 || '') }, d.caption ? String(d.caption).slice(0, 1000) : '');
      if (!res.ok) throw new Error('تلغرام رفض الملف: ' + (res.description || ''));
      return { sent: 1, name: d.name };
    }

    case 'tenders_sync': {
      const res = await syncTenders(b, d.tenders || []);
      if (d.brief) await b.kv.putJson('bot:last_brief', d.brief);
      if (d.push) res.pushed = await pushBrief(b, d.push);
      return res;
    }

    case 'tenders_list':
      return { tenders: await listTenders(b) };

    default:
      throw new Error('أمر غير معروف: ' + d.action);
  }
}
