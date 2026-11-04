// باب الدرايف لأقصى الفرات — ملف واحد لمشروع Apps Script لحاله. مولّد من apps-script-drive/ (لا تعدّل هنا).

// ===== Gate.gs =====
/**
 * باب الدرايف (بطاقة D): الوسيط (aqsa-bot) يسوي كل شي بالبوت، وهذا بس يشتغل بالدرايف.
 * ما يدز شي لتلغرام. كل الأوامر تحتاج API_KEY (نفس BOT_KEY)، ويشتغل بس جوّا الأرشيف ومجلد 09_طلبات_البوت.
 *
 *   folders                       كل مجلدات الأرشيف {id,name,parent}
 *   search {variants, limit}      ملفات الأرشيف اللي تطابق الصيغ (نفس driveQuery_ القديم)
 *   ls {folder, limit}            ملفات مجلد بالأرشيف
 *   get {file, scope, pdf, max}   بايتات ملف b64. scope=archive (الأرشيف بس) أو any (والطلبات). pdf = ملفات Google → PDF
 *   byname {name, max}            ملف باسمه («طلب مناقصة.xlsx»)
 *   put {where, name, mime, b64}  where = temp | receipts | backup | {folder: مجلد نتائج طلب}
 *   mkreq {req, files}            مجلدات الطلب (مرفقات + النتائج) وينقل ملفات «مؤقت» للمرفقات
 *   trash_temp {files}            يمسح ملفات من «مؤقت» بس
 *   receipt {file, requester, amount, description}  الوصل لمجلد الشهر وصف بورقة الوصولات
 *   sheet_requests {with_files}   صفوف الطابور القديم (لسكربت النقل لمرة وحدة)
 *   bot_settings                  إعدادات البوت القديمة اللي مو سرية (الموظفين، المدير، المراقبين، ITP_SKIP...) والمناقصات المنتقاة
 *   backup {name, json}           نسخة D1 بـ 99_قديم_ومكرر/نسخ D1
 *   clean_temp                    يمسح ملفات «مؤقت» الأقدم من يومين (نفس cleanTemp)
 *
 * هذا الملف ينحط ويه كود البوت القديم بنفس المشروع (bot/single/Code.gs)، حتى الرجوع (BOT_IN_WORKER=0) يبقى يشتغل.
 */

const GATE_ARCHIVE_ID = '18ypIMmqpsXTlMFNFN0LtX64V0ipAUXSY';
const GATE_HIDDEN = /^(97|98|99|09)_/;
const GATE_ACTIONS = ['folders', 'search', 'ls', 'get', 'byname', 'put', 'mkreq', 'trash_temp', 'receipt', 'sheet_requests', 'bot_settings', 'backup', 'clean_temp'];

function gateProp_(name) {
  return PropertiesService.getScriptProperties().getProperty(name) || '';
}

function gateChild_(parent, name) {
  const it = parent.getFoldersByName(name);
  return it.hasNext() ? it.next() : parent.createFolder(name);
}

function gateRoot_() { return DriveApp.getFolderById(gateProp_('ROOT_FOLDER_ID')); }
function gateTemp_() { return gateChild_(gateRoot_(), 'مؤقت'); }

/** كل المجلدات تحت الأرشيف (كاش 6 ساعات). */
function gateFolders_() {
  const cache = CacheService.getScriptCache();
  const hit = cache.get('gate_folders');
  if (hit) return JSON.parse(hit);
  const list = [{ id: GATE_ARCHIVE_ID, name: '', parent: '' }];
  for (let i = 0; i < list.length && list.length < 3000; i++) {
    const it = DriveApp.getFolderById(list[i].id).getFolders();
    while (it.hasNext()) {
      const f = it.next();
      list.push({ id: f.getId(), name: f.getName(), parent: list[i].id });
    }
  }
  try { cache.put('gate_folders', JSON.stringify(list), 21600); } catch (e) { /* أكبر من حد الكاش */ }
  return list;
}

function gateFolderSet_() {
  const set = {};
  gateFolders_().forEach(function (f) { set[f.id] = true; });
  return set;
}

function gateInArchive_(file, set) {
  const it = file.getParents();
  while (it.hasNext()) if (set[it.next().getId()]) return true;
  return false;
}

/** ملف أو مجلد داخل 09_طلبات_البوت (لحد 4 مستويات). */
function gateInRequests_(item) {
  const root = gateProp_('ROOT_FOLDER_ID');
  if (!root) return false;
  if (item.getId && item.getId() === root) return true;
  let parents = item.getParents();
  for (let depth = 0; depth < 5 && parents.hasNext(); depth++) {
    const p = parents.next();
    if (p.getId() === root) return true;
    parents = p.getParents();
  }
  return false;
}

function gateInTemp_(file) {
  const temp = gateTemp_().getId();
  const it = file.getParents();
  while (it.hasNext()) if (it.next().getId() === temp) return true;
  return false;
}

function gateView_(f) {
  return { id: f.getId(), name: f.getName(), mime: f.getMimeType(), size: f.getSize(), url: f.getUrl() };
}

function gateFile_(id) {
  try {
    const f = DriveApp.getFileById(String(id));
    if (f.isTrashed()) throw new Error('trashed');
    return f;
  } catch (e) {
    throw new Error('not_found');
  }
}

/** بايتات الملف (ملفات Google تتحول PDF). max = حد البايتات؛ أكبر منه يرجّع too_big بدون بايتات. */
function gateBytes_(f, pdf, max) {
  const out = gateView_(f);
  let blob;
  if (f.getMimeType().indexOf('application/vnd.google-apps') === 0) {
    if (!pdf) { out.too_big = true; return out; }
    blob = f.getAs(MimeType.PDF);
    out.name = f.getName() + '.pdf';
    out.mime = 'application/pdf';
  } else {
    if (max && f.getSize() > max) { out.too_big = true; return out; }
    blob = f.getBlob();
  }
  const bytes = blob.getBytes();
  out.size = bytes.length;
  if (max && bytes.length > max) { out.too_big = true; return out; }
  out.b64 = Utilities.base64Encode(bytes);
  return out;
}

function gateQuery_(words) {
  return words.map(function (w) {
    const v = String(w).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
    return "(title contains '" + v + "' or fullText contains '" + v + "')";
  }).join(' and ') + ' and trashed = false';
}

function gateNow_() { return Utilities.formatDate(new Date(), 'Asia/Baghdad', 'yyyy-MM-dd HH:mm'); }

/** يرجّع النتيجة، أو null إذا الأمر مو من أوامر الباب. */
function handleGate_(d) {
  if (GATE_ACTIONS.indexOf(d.action) < 0) return null;
  switch (d.action) {
    case 'folders':
      return { folders: gateFolders_() };

    case 'search': {
      const set = gateFolderSet_();
      const limit = Math.min(Number(d.limit) || 8, 20);
      const out = [];
      const seen = {};
      (d.variants || []).slice(0, 4).forEach(function (variant) {
        if (!variant || !variant.length) return;
        const it = DriveApp.searchFiles(gateQuery_(variant.slice(0, 5)));
        let n = 0, got = 0;
        while (it.hasNext() && got < limit && n < 200) {
          const f = it.next();
          n++;
          if (seen[f.getId()] || !gateInArchive_(f, set)) continue;
          seen[f.getId()] = true;
          got++;
          const parent = f.getParents();
          out.push({ id: f.getId(), name: f.getName(), folder: parent.hasNext() ? parent.next().getName() : '' });
        }
      });
      return { files: out };
    }

    case 'ls': {
      if (!gateFolderSet_()[d.folder]) throw new Error('not_in_archive');
      const files = [];
      const it = DriveApp.getFolderById(d.folder).getFiles();
      const limit = Math.min(Number(d.limit) || 200, 200);
      while (it.hasNext() && files.length < limit) {
        const f = it.next();
        files.push({ id: f.getId(), name: f.getName() });
      }
      return { files: files };
    }

    case 'get': {
      const f = gateFile_(d.file);
      const inArchive = gateInArchive_(f, gateFolderSet_());
      if (!inArchive && !(d.scope === 'any' && gateInRequests_(f))) throw new Error('not_in_archive');
      const out = gateBytes_(f, !!d.pdf, Number(d.max) || 45 * 1024 * 1024);
      out.in_archive = inArchive;
      return out;
    }

    case 'byname': {
      const it = DriveApp.getFilesByName(String(d.name || ''));
      while (it.hasNext()) {
        const f = it.next();
        if (f.isTrashed()) continue;
        const out = gateBytes_(f, false, Number(d.max) || 45 * 1024 * 1024);
        out.found = true;
        return out;
      }
      return { found: false };
    }

    case 'put': {
      let folder;
      if (d.where === 'temp') folder = gateTemp_();
      else if (d.where === 'receipts') folder = gateReceiptsFolder_();
      else if (d.where === 'backup') folder = gateBackupFolder_();
      else if (d.where && d.where.folder) {
        folder = DriveApp.getFolderById(String(d.where.folder));
        if (!gateInRequests_(folder)) throw new Error('folder_not_allowed');
      } else throw new Error('bad where');
      const name = String(d.name || 'ملف').replace(/[\/\\]/g, '-').slice(0, 200);
      const blob = Utilities.newBlob(Utilities.base64Decode(d.b64 || ''), d.mime || 'application/octet-stream', name);
      return gateView_(folder.createFile(blob));
    }

    case 'mkreq': {
      const r = d.req || {};
      if (!/^R\d{6}-\d{3}$/.test(String(r.id || ''))) throw new Error('bad request id');
      const parts = [r.id, r.type, r.company, r.number].filter(String).join('_').replace(/[\/\\]/g, '-');
      const folder = gateChild_(gateRoot_(), 'الطلبات').createFolder(parts);
      const attachments = folder.createFolder('مرفقات');
      const results = folder.createFolder('النتائج');
      const moved = [];
      (d.files || []).forEach(function (id) {
        const f = gateFile_(id);
        if (!gateInTemp_(f)) return;
        f.moveTo(attachments);
        moved.push(gateView_(f));
      });
      return { folder_id: folder.getId(), attachments_folder_id: attachments.getId(), results_folder_id: results.getId(), files: moved };
    }

    case 'trash_temp': {
      let n = 0;
      (d.files || []).forEach(function (id) {
        try {
          const f = DriveApp.getFileById(String(id));
          if (gateInTemp_(f)) { f.setTrashed(true); n++; }
        } catch (e) { /* تجاهل */ }
      });
      return { trashed: n };
    }

    case 'receipt': {
      const f = gateFile_(d.file);
      if (!gateInTemp_(f)) throw new Error('receipt file must be in temp');
      const ext = (f.getName().match(/\.[A-Za-z0-9]+$/) || ['.jpg'])[0];
      f.moveTo(gateReceiptsFolder_());
      f.setName(Utilities.formatDate(new Date(), 'Asia/Baghdad', 'yyyy-MM-dd') + '_' + d.amount + '_' +
        String(d.description || '').slice(0, 40).replace(/[\/\\]/g, '-') + ext);
      SpreadsheetApp.openById(gateProp_('SHEET_ID')).getSheetByName('الوصولات')
        .appendRow([gateNow_(), d.requester || '', Number(d.amount) || 0, d.description || '', f.getUrl()]);
      return { id: f.getId(), url: f.getUrl() };
    }

    case 'sheet_requests': {
      const values = SpreadsheetApp.openById(gateProp_('SHEET_ID')).getSheetByName('الطلبات').getDataRange().getValues();
      const out = [];
      for (let i = 1; i < values.length; i++) {
        const v = values[i];
        if (!v[0]) continue;
        const cell = function (x) {
          return Object.prototype.toString.call(x) === '[object Date]' ? Utilities.formatDate(x, 'Asia/Baghdad', 'yyyy-MM-dd HH:mm') : String(x == null ? '' : x);
        };
        const req = {
          id: cell(v[0]), created: cell(v[1]), type: cell(v[2]), chat_id: cell(v[3]), requester: cell(v[4]), company: cell(v[5]),
          number: cell(v[6]), entity: cell(v[7]), closing: cell(v[8]), price: cell(v[9]), reason: cell(v[10]), notes: cell(v[11]),
          folder_id: cell(v[12]), results_folder_id: cell(v[13]), status: cell(v[14]), status_note: cell(v[15]), updated: cell(v[16])
        };
        if (d.with_files) req.files = gateRequestFiles_(req);
        out.push(req);
      }
      return { requests: out };
    }

    case 'bot_settings': {
      const out = {};
      ['ALLOWED_IDS', 'MANAGER_ID', 'WATCH_IDS', 'ITP_SKIP', 'ITP_EVAL', 'LAST_BRIEF', 'REQ_COUNTER'].forEach(function (k) { out[k] = gateProp_(k); });
      const sh = SpreadsheetApp.openById(gateProp_('SHEET_ID')).getSheetByName('المناقصات');
      out.tenders = [];
      if (sh) {
        const cell = function (x) {
          return Object.prototype.toString.call(x) === '[object Date]' ? Utilities.formatDate(x, 'Asia/Baghdad', 'yyyy-MM-dd') : String(x == null ? '' : x);
        };
        const values = sh.getDataRange().getValues();
        for (let i = 1; i < values.length; i++) {
          const r = values[i];
          if (!r[0]) continue;
          out.tenders.push({ key: cell(r[0]), added: cell(r[1]), entity: cell(r[2]), title: cell(r[3]), number: cell(r[4]), gov: cell(r[5]),
            category: cell(r[6]), cost: cell(r[7]), closing: cell(r[8]), link: cell(r[9]), fit: cell(r[10]), notes: cell(r[11]), status: cell(r[12]), updated: cell(r[13]) });
        }
      }
      return out;
    }

    case 'clean_temp': {
      const limit = Date.now() - 2 * 24 * 3600 * 1000;
      const it = gateTemp_().getFiles();
      let n = 0;
      while (it.hasNext()) {
        const f = it.next();
        if (f.getDateCreated().getTime() < limit) { f.setTrashed(true); n++; }
      }
      return { trashed: n };
    }

    case 'backup': {
      const name = String(d.name || ('d1-' + gateNow_() + '.json')).replace(/[\/\\]/g, '-');
      const file = gateBackupFolder_().createFile(Utilities.newBlob(String(d.json || ''), 'application/json', name));
      return { id: file.getId(), url: file.getUrl() };
    }
  }
  return null;
}

/** ملفات «مرفقات» و«النتائج» لطلب من الجدول (للنقل). */
function gateRequestFiles_(req) {
  const out = [];
  const add = function (folder, kind) {
    const it = folder.getFiles();
    while (it.hasNext()) {
      const v = gateView_(it.next());
      v.kind = kind;
      out.push(v);
    }
  };
  try {
    if (req.folder_id) {
      const att = DriveApp.getFolderById(req.folder_id).getFoldersByName('مرفقات');
      if (att.hasNext()) add(att.next(), 'attachment');
    }
    if (req.results_folder_id) add(DriveApp.getFolderById(req.results_folder_id), 'result');
  } catch (e) { /* مجلد ممسوح */ }
  return out;
}

function gateReceiptsFolder_() {
  const month = Utilities.formatDate(new Date(), 'Asia/Baghdad', 'yyyy-MM');
  return gateChild_(gateChild_(gateRoot_(), 'الوصولات'), month);
}

function gateBackupFolder_() {
  const old = gateChild_(DriveApp.getFolderById(GATE_ARCHIVE_ID), '99_قديم_ومكرر');
  return gateChild_(old, 'نسخ D1');
}

// ===== GateMain.gs =====
/**
 * نقطة دخول باب الدرايف إذا انلصق لحاله بمشروع Apps Script جديد (bot/single/DriveGate.gs).
 * بالمشروع القديم (bot/single/Code.gs) ما ينحط هذا الملف: Api.gs يمرر أوامر الباب لـ handleGate_.
 * Script Properties المطلوبة: API_KEY، ROOT_FOLDER_ID، SHEET_ID (نفس قيم المشروع القديم).
 */
function doPost(e) {
  let d = {};
  try { d = JSON.parse((e.postData && e.postData.contents) || '{}'); } catch (err) { return gateJson_({ ok: false, error: 'bad json' }); }
  const key = gateProp_('API_KEY');
  if (!key || d.api_key !== key) return gateJson_({ ok: false, error: 'unauthorized' });
  try {
    const res = handleGate_(d);
    if (!res) return gateJson_({ ok: false, error: 'أمر غير معروف: ' + d.action });
    return gateJson_(Object.assign({ ok: true }, res));
  } catch (err) {
    return gateJson_({ ok: false, error: String(err.message || err) });
  }
}

function doGet() {
  return ContentService.createTextOutput('باب الدرايف يشتغل ✅');
}

function gateJson_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
