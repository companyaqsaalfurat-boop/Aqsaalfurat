-- REVIEW ONLY (بطاقة D). Applies on top of aqsa_executor_001..004 (same isolated aqsa_ names).
-- طابور طلبات البوت: نفس أعمدة جدول «طابور بوت أقصى الفرات» (ورقة الطلبات، 17 عمود) بأسماء bridge.py الإنكليزية.
-- Never applied with `wrangler d1 execute --remote` without Harith's explicit approval.
-- Nothing reads these tables until BOT_IN_WORKER=1.
CREATE TABLE IF NOT EXISTS aqsa_bot_requests (
 id TEXT PRIMARY KEY,                 -- رقم الطلب R261104-001
 created TEXT NOT NULL,               -- التاريخ yyyy-MM-dd HH:mm (بغداد)، نفس نص الجدول
 type TEXT NOT NULL,                  -- النوع: طلب / اعتذار / وصل
 chat_id TEXT NOT NULL,               -- chat_id مقدم الطلب
 requester TEXT NOT NULL DEFAULT '',  -- مقدم الطلب
 company TEXT NOT NULL DEFAULT '',    -- الشركة
 number TEXT NOT NULL DEFAULT '',     -- رقم الدعوة
 entity TEXT NOT NULL DEFAULT '',     -- الجهة
 closing TEXT NOT NULL DEFAULT '',    -- موعد الغلق
 price TEXT NOT NULL DEFAULT '',      -- السعر
 reason TEXT NOT NULL DEFAULT '',     -- السبب
 notes TEXT NOT NULL DEFAULT '',      -- ملاحظات (نص الطلب)
 folder_id TEXT NOT NULL DEFAULT '',  -- مجلد الطلب بالدرايف
 results_folder_id TEXT NOT NULL DEFAULT '', -- مجلد النتائج
 status TEXT NOT NULL,                -- الحالة (نصوص STATUS نفسها)
 status_note TEXT NOT NULL DEFAULT '',-- ملاحظة الحالة
 updated TEXT NOT NULL,               -- آخر تحديث
 day TEXT NOT NULL,                   -- yymmdd من الرقم، لعداد اليوم
 seq INTEGER NOT NULL,                -- التسلسل بنفس اليوم
 source TEXT NOT NULL DEFAULT 'worker' CHECK(source IN ('worker','sheet')), -- sheet = انتقل من الجدول
 UNIQUE(day, seq)
);
CREATE INDEX IF NOT EXISTS aqsa_bot_requests_status ON aqsa_bot_requests(status, created);
CREATE INDEX IF NOT EXISTS aqsa_bot_requests_chat ON aqsa_bot_requests(chat_id, created);

-- ملفات الطلب: المرفقات (من مقدم الطلب) والنتائج (من Claude). البايتات بالدرايف بس.
CREATE TABLE IF NOT EXISTS aqsa_bot_request_files (
 request_id TEXT NOT NULL REFERENCES aqsa_bot_requests(id),
 kind TEXT NOT NULL CHECK(kind IN ('attachment','result')),
 drive_id TEXT NOT NULL,
 name TEXT NOT NULL,
 mime TEXT NOT NULL DEFAULT 'application/octet-stream',
 size INTEGER NOT NULL DEFAULT 0,
 url TEXT NOT NULL DEFAULT '',
 added_at TEXT NOT NULL,
 PRIMARY KEY(request_id, drive_id)
);
CREATE INDEX IF NOT EXISTS aqsa_bot_request_files_kind ON aqsa_bot_request_files(request_id, kind);
