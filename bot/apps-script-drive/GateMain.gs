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
