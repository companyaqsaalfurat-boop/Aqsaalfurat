#!/usr/bin/env python3
"""بطاقة D 7: نقل لمرة وحدة من جدول «طابور بوت أقصى الفرات» لـ D1 وKV. **يطلّع ملفات للمراجعة بس، ما يطبّق شي.**

يقرا من Apps Script (باب الدرايف بنفس المشروع) بـ BOT_URL (ينتهي بـ /exec) وBOT_KEY:
  python bot_migrate_to_d1.py export <مجلد_إخراج>

ويطلّع:
  requests.sql   INSERT OR IGNORE لكل الطلبات وملفاتها (source='sheet')؛ التكرار ما يخرب شي
  kv.json        bot:cfg (الموظفين والمدير والمراقبين)، bot:itp_skip، bot:itp_eval، bot:last_brief، bot:tenders
  summary.txt    العدد بكل حالة، والطلبات المفتوحة

التطبيق بموافقة حارث بس (D1 الإنتاج):
  npx wrangler d1 execute suhail-live --remote --file aqsa_executor_005_bot_requests_REVIEW_ONLY.sql
  npx wrangler d1 execute suhail-live --remote --file <مجلد>/requests.sql
  npx wrangler kv bulk put --binding OFFICE_KV <مجلد>/kv.json
"""
import json
import os
import re
import sys
import time
import urllib.request

COLS = ["id", "created", "type", "chat_id", "requester", "company", "number", "entity", "closing", "price", "reason", "notes",
        "folder_id", "results_folder_id", "status", "status_note", "updated"]
OPEN = {"جديد", "قيد العمل", "جاهز", "بانتظار موافقة المدير", "مرجّع للتعديل", "موافق عليه"}


def gate(action, **data):
    url, key = os.environ.get("BOT_URL"), os.environ.get("BOT_KEY")
    if not url or not key:
        sys.exit("BOT_URL (رابط Apps Script) و BOT_KEY لازم يكونون بالبيئة")
    data.update(action=action, api_key=key)
    req = urllib.request.Request(url, data=json.dumps(data).encode("utf-8"), headers={"Content-Type": "application/json"}, method="POST")
    for attempt in range(4):
        try:
            with urllib.request.urlopen(req, timeout=300) as res:
                body = json.loads(res.read().decode("utf-8"))
            break
        except (ValueError, OSError):
            time.sleep(2 * (attempt + 1))
    else:
        sys.exit("Apps Script ما رد")
    if not body.get("ok"):
        sys.exit("خطأ: " + str(body.get("error")) + (" (الصق Code.gs الجديد أول، بيه باب الدرايف)" if "غير معروف" in str(body.get("error")) else ""))
    return body


def q(v):
    return "'" + str("" if v is None else v).replace("'", "''") + "'"


def ids(s):
    out = []
    for x in str(s or "").split(","):
        x = x.strip()
        if x and x not in out:
            out.append(x)
    return out


def build(requests, settings):
    lines = ["-- مولّد من bot_migrate_to_d1.py. INSERT OR IGNORE: إذا الطلب موجود ما يتغير.", "BEGIN TRANSACTION;"]
    skipped = []
    for r in requests:
        m = re.match(r"^R(\d{6})-(\d+)$", str(r.get("id", "")))
        if not m:
            skipped.append(r.get("id"))
            continue
        vals = [q(r.get(c, "")) for c in COLS] + [q(m.group(1)), str(int(m.group(2))), "'sheet'"]
        lines.append("INSERT OR IGNORE INTO aqsa_bot_requests(" + ",".join(COLS) + ",day,seq,source) VALUES(" + ",".join(vals) + ");")
        for f in r.get("files") or []:
            lines.append("INSERT OR IGNORE INTO aqsa_bot_request_files(request_id,kind,drive_id,name,mime,size,url,added_at) VALUES(" +
                         ",".join([q(r["id"]), q(f.get("kind")), q(f.get("id")), q(f.get("name")), q(f.get("mime") or "application/octet-stream"),
                                   str(int(f.get("size") or 0)), q(f.get("url")), q(r.get("updated") or r.get("created"))]) + ");")
    lines.append("COMMIT;")
    kv = [{"key": "bot:cfg", "value": json.dumps({"allowed": ids(settings.get("ALLOWED_IDS")), "manager": str(settings.get("MANAGER_ID") or ""),
                                                   "watch": ids(settings.get("WATCH_IDS"))}, ensure_ascii=False)}]
    for prop, key in (("ITP_SKIP", "bot:itp_skip"), ("ITP_EVAL", "bot:itp_eval"), ("LAST_BRIEF", "bot:last_brief")):
        raw = settings.get(prop)
        if raw:
            json.loads(raw)  # لازم JSON صالح
            kv.append({"key": key, "value": raw})
    if settings.get("tenders"):
        kv.append({"key": "bot:tenders", "value": json.dumps(settings["tenders"], ensure_ascii=False)})
    requests = [r for r in requests if r.get("id") not in skipped]
    counts = {}
    for r in requests:
        counts[r.get("status")] = counts.get(r.get("status"), 0) + 1
    opened = [r["id"] for r in requests if r.get("status") in OPEN]
    summary = ["الطلبات المنقولة: %d" % len(requests)] + ["  %s: %d" % kv_ for kv_ in counts.items()] + \
              ["المفتوحة (%d): %s" % (len(opened), "، ".join(opened) or "لا يوجد"),
               "عداد Apps Script القديم (REQ_COUNTER): %s" % (settings.get("REQ_COUNTER") or "؟")]
    if skipped:
        summary.append("انتركت (رقم مو بالصيغة): " + "، ".join(map(str, skipped)))
    return "\n".join(lines) + "\n", kv, "\n".join(summary) + "\n"


def main(argv):
    if len(argv) != 2 or argv[0] != "export":
        sys.exit(__doc__)
    out = argv[1]
    os.makedirs(out, exist_ok=True)
    requests = gate("sheet_requests", with_files=True)["requests"]
    settings = gate("bot_settings")
    sql, kv, summary = build(requests, settings)
    with open(os.path.join(out, "requests.sql"), "w", encoding="utf-8") as fh:
        fh.write(sql)
    with open(os.path.join(out, "kv.json"), "w", encoding="utf-8") as fh:
        json.dump(kv, fh, ensure_ascii=False, indent=1)
    with open(os.path.join(out, "summary.txt"), "w", encoding="utf-8") as fh:
        fh.write(summary)
    print(summary)
    print("الملفات بـ " + out + ". ما انطبق شي على D1؛ التطبيق بموافقة حارث بس.")


if __name__ == "__main__":
    main(sys.argv[1:])
