// تلغرام من الوسيط (نفس tg_ send_ edit_ answerCallback_ sendDriveFile_ downloadTelegramFile_ بـ Apps Script).
export function telegram(env) {
  const base = 'https://api.telegram.org/bot' + env.TG_TOKEN + '/';
  async function call(method, payload) {
    try {
      const r = await fetch(base + method, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      const b = await r.json().catch(() => ({ ok: r.ok }));
      if (!b.ok) console.log('Telegram ' + method + ' failed: ' + (b.description || r.status));
      return b;
    } catch (e) {
      console.log('Telegram ' + method + ' error: ' + (e && e.message));
      return { ok: false };
    }
  }
  return {
    call,
    send(chatId, text, keyboard) {
      const p = { chat_id: String(chatId), text: String(text).slice(0, 4096), parse_mode: 'HTML' };
      if (keyboard) p.reply_markup = { inline_keyboard: keyboard };
      return call('sendMessage', p);
    },
    edit(chatId, messageId, text, keyboard) {
      const p = { chat_id: String(chatId), message_id: messageId, text: String(text).slice(0, 4096), parse_mode: 'HTML' };
      if (keyboard) p.reply_markup = { inline_keyboard: keyboard };
      return call('editMessageText', p);
    },
    answer(callbackId, text) { return call('answerCallbackQuery', { callback_query_id: callbackId, text: text || '' }); },
    /** file = {name, mime, bytes}. الكابشن نص عادي مثل القديم. */
    async sendDocument(chatId, file, caption, keyboard) {
      try {
        const fd = new FormData();
        fd.append('chat_id', String(chatId));
        fd.append('document', new Blob([file.bytes], { type: file.mime || 'application/octet-stream' }), file.name || 'ملف');
        if (caption) fd.append('caption', String(caption).slice(0, 1024));
        if (keyboard) fd.append('reply_markup', JSON.stringify({ inline_keyboard: keyboard }));
        const r = await fetch(base + 'sendDocument', { method: 'POST', body: fd });
        return await r.json().catch(() => ({ ok: r.ok }));
      } catch (e) {
        return { ok: false, description: e && e.message };
      }
    },
    /** ملف دزّه المستخدم (حد تلغرام للتنزيل 20 ميغا). */
    async download(fileId, fileName) {
      const info = await call('getFile', { file_id: fileId });
      if (!info.ok) throw new Error('تعذّر تنزيل الملف من تلغرام');
      const path = info.result.file_path;
      const r = await fetch('https://api.telegram.org/file/bot' + env.TG_TOKEN + '/' + path);
      if (!r.ok) throw new Error('تعذّر تنزيل الملف من تلغرام');
      const bytes = new Uint8Array(await r.arrayBuffer());
      return { name: fileName || ('ملف_' + Date.now() + '.' + path.split('.').pop()), mime: r.headers.get('content-type') || 'application/octet-stream', bytes };
    }
  };
}
