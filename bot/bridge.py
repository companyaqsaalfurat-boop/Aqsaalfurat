#!/usr/bin/env python3
"""جسر Claude ↔ بوت أقصى الفرات (Google Apps Script).

يحتاج متغيرين بالبيئة:
  BOT_URL  رابط الـ Web app (ينتهي بـ /exec)
           بعد نقل البوت للوسيط (بطاقة D): BOT_VIA=worker بالبيئة (أو BOT_URL=<الوسيط>/bot/api)، ونفس BOT_KEY
  BOT_KEY  مفتاح API من showConfig()

الأوامر:
  bridge.py list [status]                     الطلبات الجديدة (أو حالة معيّنة، "" = الكل)
  bridge.py files <id>                        مرفقات الطلب (ids بالدرايف)
  bridge.py update <id> <status> [note] [--notify]
  bridge.py upload <id> <file>...             يرفع ملفات النتائج لمجلد "النتائج"
  bridge.py deliver <id> [--manager] [--msg النص]
  bridge.py notify <manager|all|chat_id> <text>
  bridge.py sendfile <manager|owner> <file>... [--msg النص]   ملف مباشرة بدون طلب (دراسة، تقرير)
  bridge.py tenders <file.json> [--push manager|all]   يحدّث مناقصات اليوم (JSON فيه tenders وbrief)
  bridge.py tenders-list
  bridge.py number next|log [عدد]             الرقم الصادر التالي / آخر الأرقام المحجوزة (من عداد D1)
  bridge.py number reserve <عدد> [--subject ..] [--entity ..] [--tender ..] [--ref ..]
  bridge.py number seed <الرقم_التالي> [--skip 241,242]    يبذر العداد مرة وحدة (الثاني مرفوض؛ بعد تأكيد حارث بس)

الملفات ترتفع من هنا مباشرة كـ base64، فما تمر على المحادثة.

«إيد Claude» على لابتوب الشركة (عبر وسيط Cloudflare، تحتاج PC_KEY بالبيئة، وOFFICE_URL اختياري):
  bridge.py pc roots                          المجلدات المسموحة ومجلد المصنع
  bridge.py pc ls <مسار>                       محتويات مجلد
  bridge.py pc find <مسار> <نمط>               بحث (مثل *.docx)
  bridge.py pc get <مسار> [ملف_محلي]           يسحب ملف للجلسة
  bridge.py pc put <ملف_محلي> <مسار>           يحط ملف (النسخة القديمة تنحفظ بـ _نسخ_قبل_التعديل)
  bridge.py pc mkdir <مسار> | copy <من> <إلى> | print <مسار>
  bridge.py pc tender <طلب.xlsx|json> [--dry]  يبني مناقصة بالمصنع (ملف محلي أو مسار باللابتوب)
  bridge.py pc check <مسار_طلب> | docs [أيام]
  bridge.py pc status | printers | log [سطور] | zip <مجلد> [ملف.zip]
  bridge.py pc office <أمر> [مسار] [--json '{...}']    Excel وWord وPowerPoint وPDF بلا فتح برنامج
       Excel: xlsx_sheets | xlsx_read | xlsx_find | xlsx_set | xlsx_append | xlsx_new | xlsx_add_sheet
       Word:  docx_read | docx_tables | docx_replace | docx_new | docx_append
       PPT:   pptx_read | pptx_replace | pptx_new | pptx_add
       PDF:   pdf_info | pdf_text | pdf_merge | pdf_split | pdf_rotate | pdf_delete_pages | pdf_crop
       كتب:   doc_paras | doc_edit | doc_revert | doc_versions | doc_preview  (تعديل فقرة فقرة، نسخ بدون كتابة فوق الأصل)
       أمثلة: office xlsx_read "G:\\...\\سجل.xlsx"
              office xlsx_set <مسار> --json '{"cells":{"B2":777,"C2":"=B2*2"}}'
              office pdf_merge --json '{"paths":["G:\\..\\a.pdf","G:\\..\\b.pdf"],"out":"G:\\..\\كامل.pdf"}'
  bridge.py pc pdf <مسار Word/Excel/PowerPoint> [out.pdf]   تحويل لـ PDF بالبرنامج الحقيقي
لابتوب حارث (المصنع، factory_agent.py؛ ما يطبع):
  bridge.py fx status | roots | ls <مسار> | mkdir <مسار> | get <مسار> [ملف] | put <ملف_محلي> <مسار>
  bridge.py fx study <وثائق.pdf محلي أو مسار هناك>      دراسة بمحرك المصنع (ما تجيز البناء)
  bridge.py fx build <وثائق> <cfg.json محلي> <قوالب> <مجلد_إخراج> [--pdf]     مسودة بلا أرقام
  bridge.py fx official <نفسها> --decision "R… ندخل" [--pdf] [--archive]       رسمي: موافقة تلغرام + حجز أرقام
  bridge.py fx part4 <طلب.xlsx> | office <أمر> [مسار] [--json '{...}']
  bridge.py fx check <مجلد الحزمة هناك>                  المدقق بالمصنع (غلط = يوكف)
  bridge.py check <مجلد الحزمة محلي> [--expect f.json]    المدقق هنا
  bridge.py deliver <id> --manager --package <مجلد محلي> | --fx-package <مجلد هناك>   يدقق أول ويوكف إذا اكو غلط
  bridge.py fx install <اسم> | sync_code                (موافقة تلغرام)
مكتبة الأوامر الحساسة (توصل لصاحب البوت بتلغرام وما تتنفذ إلا يوافق خلال ساعة):
  bridge.py pc install <sumatra|libreoffice|python|gdrive|7zip|chrome|acrobat>
  bridge.py pc default_printer "<اسم الطابعة>" | clear_queue | close_word | wake_time 07:45
  bridge.py pc screenshot [ملف.png]
  bridge.py pc open_url <https://...>         يفتح رابط بالمتصفح على اللابتوب
  bridge.py pc update [--notes "شنو تغيّر"]  يحزم bot/laptop (النسخة من VERSION)، يوقّعه بـ UPDATE_KEY،
                                              يحطه بمجلد المصنع («_تحديثات»)، ويطلب الموافقة للتنصيب
اللابتوب يسأل كل 5 ثواني، فالنتيجة توصل خلال ثواني إذا شغّال.
Codex يستعمل نفس الأوامر بـ CODEX_KEY بالبيئة بدل PC_KEY (رسائل الموافقة تبين «Codex يطلب»).

طابور مهام AQSA NEXUS (حارث يسوي المهمة بالموقع /nexus، وClaude أو Codex يسحبها):
  bridge.py ai list [open|all|new|done]       المهام المفتوحة (الافتراضي)
  bridge.py ai take <id>                      بديت بيها (تبين «قيد العمل» بالموقع)
  bridge.py ai done <id> <نص أو ملف.md> [--status done]   الجواب يطلع بالموقع ويوصل لحارث بالتلغرام
  bridge.py ai cancel <id>
  أي أمر لابتوب تقترحه بالجواب اكتبه ببلوك ```aqsa [{"op":"print","args":{"path":"..."}}]``` وحارث يضغط تنفيذ.
"""
import base64
import json
import mimetypes
import os
import sys
import time
import urllib.error
import urllib.request

MIME = {
    ".pdf": "application/pdf",
    ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".zip": "application/zip",
}


def bot_url():
    """بطاقة D: BOT_VIA=worker (أو BOT_URL ينتهي بـ /bot/api) = الأوامر تروح للوسيط، وإلا Apps Script مثل قبل."""
    url = os.environ.get("BOT_URL", "")
    if os.environ.get("BOT_VIA") == "worker":
        return office_base() + "/bot/api"
    return url


def call(payload):
    url = bot_url()
    key = os.environ.get("BOT_KEY")
    if not url or not key:
        sys.exit("BOT_URL و BOT_KEY لازم يكونون بالبيئة")
    payload["api_key"] = key
    if url.rstrip("/").endswith("/bot/api"):
        return worker_call(url, payload)
    req = urllib.request.Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    # Apps Script يرد بتحويل 302 لرابط النتيجة، وurllib يتبعه بـ GET تلقائياً
    # Apps Script يرجّع أحياناً صفحة HTML بدل JSON (ضغط مؤقت)، فنعيد المحاولة
    body = None
    for attempt in range(4):
        try:
            with urllib.request.urlopen(req, timeout=300) as res:
                body = json.loads(res.read().decode("utf-8"))
            break
        except (ValueError, OSError):
            time.sleep(2 * (attempt + 1))
    if body is None:
        sys.exit("البوت ما رد بشكل صحيح بعد 4 محاولات (Apps Script مشغول). جرّب بعد دقيقة.")
    if not body.get("ok"):
        sys.exit("خطأ من البوت: " + str(body.get("error")))
    return body


OFFICE_URL = "https://aqsa-bot.companyaqsaalfurat.workers.dev"


def worker_call(url, payload):
    """نفس عقد Apps Script بس من الوسيط (/bot/api): رد JSON مباشر بدون تحويل."""
    req = urllib.request.Request(url, data=json.dumps(payload).encode("utf-8"), method="POST",
                                 headers={"Content-Type": "application/json", "User-Agent": "aqsa-bridge"})
    body = None
    for attempt in range(3):
        try:
            with urllib.request.urlopen(req, timeout=300) as res:
                body = json.loads(res.read().decode("utf-8"))
            break
        except urllib.error.HTTPError as e:
            try:
                body = json.loads(e.read().decode("utf-8"))
            except ValueError:
                body = {"ok": False, "error": "HTTP %s" % e.code}
            break
        except (ValueError, OSError):
            time.sleep(2 * (attempt + 1))
    if body is None:
        sys.exit("الوسيط ما رد بعد 3 محاولات. جرّب بعد دقيقة.")
    if not body.get("ok"):
        why = str(body.get("error"))
        if why == "BOT_IN_WORKER_OFF":
            why += " (البوت بعده بـ Apps Script: شيل BOT_VIA=worker من البيئة، أو فعّل BOT_IN_WORKER=1 بالوسيط)"
        sys.exit("خطأ من البوت: " + why)
    return body


def pc_headers():
    # Codex ياخذ مفتاح لحاله (CODEX_KEY) حتى ينسحب منه بدون ما يوكف Claude
    key = os.environ.get("PC_KEY") or os.environ.get("CODEX_KEY")
    if not key:
        sys.exit("PC_KEY (أو CODEX_KEY لـ Codex) لازم يكون بالبيئة، نفس اللي بإعدادات الوسيط")
    return {"Content-Type": "application/json", "X-PC-Key": key, "User-Agent": "aqsa-bridge"}


def office_base():
    return os.environ.get("OFFICE_URL", OFFICE_URL).rstrip("/")


def ai_call(payload=None):
    """طابور مهام NEXUS: بدون payload يرجّع المهام، وبيه يرسل take/result/status."""
    data = json.dumps(payload).encode("utf-8") if payload else None
    req = urllib.request.Request(office_base() + "/pc/ai", data=data, headers=pc_headers(),
                                 method="POST" if payload else "GET")
    with urllib.request.urlopen(req, timeout=60) as res:
        body = json.loads(res.read().decode("utf-8"))
    if not body.get("ok"):
        sys.exit("الوسيط رفض: " + str(body.get("error")))
    return body


def ai_main(args):
    sub = args[0] if args else "list"
    if sub == "list":
        jobs = ai_call()["jobs"]
        want = args[1] if len(args) > 1 else "open"
        if want == "open":
            jobs = [j for j in jobs if j["status"] in ("new", "working")]
        elif want != "all":
            jobs = [j for j in jobs if j["status"] == want]
        return jobs
    if sub == "take":
        return ai_call({"action": "take", "id": args[1]})["job"]
    if sub == "done":
        status = option(args, "--status") or "done"
        text = " ".join(args[2:])
        if len(args) == 3 and os.path.isfile(args[2]):
            with open(args[2], encoding="utf-8") as fh:
                text = fh.read()
        return ai_call({"action": "result", "id": args[1], "result": text, "status": status})["job"]
    if sub == "cancel":
        return ai_call({"action": "status", "id": args[1], "status": "cancel"})["job"]
    sys.exit("ai list [open|all|new|done] | ai take <id> | ai done <id> <نص أو ملف> | ai cancel <id>")


def pc_call(op, args, wait=600, target=None):
    base = office_base()
    hdr = pc_headers()
    body = {"op": op, "args": args}
    if target:
        body["target"] = target
    req = urllib.request.Request(base + "/pc/cmd", data=json.dumps(body).encode("utf-8"),
                                 headers=hdr, method="POST")
    with urllib.request.urlopen(req, timeout=120) as res:
        sent = json.loads(res.read().decode("utf-8"))
    if not sent.get("ok"):
        sys.exit("الوسيط رفض: " + str(sent.get("error")))
    if sent.get("awaiting_approval"):
        print("🟡 الأمر يحتاج موافقة صاحب البوت بتلغرام؛ أنتظر (لحد ساعة)…", file=sys.stderr)
        wait = max(wait, 3700)
    if sent.get("now", 0) - sent.get("seen", 0) > 6 * 60 * 1000:
        print("⚠️ اللابتوب ما سأل من أكثر من 6 دقايق (مطفي أو نايم)؛ الأمر ينتظر بالطابور.", file=sys.stderr)
    deadline = time.time() + wait
    while time.time() < deadline:
        time.sleep(3)
        r = urllib.request.Request(base + "/pc/result?id=" + sent["id"], headers=hdr)
        try:
            with urllib.request.urlopen(r, timeout=60) as res:
                body = json.loads(res.read().decode("utf-8"))
        except OSError:
            continue
        if body.get("pending"):
            continue
        if not body.get("ok"):
            sys.exit("اللابتوب: " + str(body.get("error")))
        return body.get("data")
    sys.exit("ما وصلت نتيجة خلال %d ثانية (الأمر %s بالطابور)" % (wait, sent["id"]))


def number_call(payload):
    req = urllib.request.Request(office_base() + "/pc/number", data=json.dumps(payload).encode("utf-8"),
                                 headers=pc_headers(), method="POST")
    with urllib.request.urlopen(req, timeout=60) as res:
        return json.loads(res.read().decode("utf-8"))


def number_main(args):
    """عداد الرقم الصادر بالوسيط (D1). مفتاح PC_KEY بس؛ ما يرجع للملف إذا الوسيط وكف."""
    if not args or args[0] not in ("next", "reserve", "log", "seed"):
        sys.exit("number next | reserve <عدد> | log [عدد] | seed <الرقم_التالي>")
    op, rest = args[0], list(args[1:])
    if op == "next":
        return number_call({"action": "next"})
    if op == "log":
        return number_call({"action": "log", "limit": int(rest[0]) if rest else 50})
    if op == "reserve":
        payload = {"action": "reserve", "count": int(rest[0]) if rest else 1}
        rest = rest[1:]
        for opt, key in (("--subject", "subject"), ("--entity", "entity"), ("--tender", "tender_number"), ("--ref", "ref")):
            v = option(rest, opt)
            if v:
                payload[key] = v
        return number_call(payload)
    skip = option(rest, "--skip")
    if not rest:
        sys.exit("number seed <الرقم_التالي> [--skip 241,242]")
    return number_call({"action": "seed", "next_number": int(rest[0]),
                        "skipped": [int(x) for x in skip.split(",") if x.strip()] if skip else []})


def fx_main(args):
    """لابتوب حارث (المصنع): دراسة وبناء المناقصات وتعديل الكتب والبرامج. ما يطبع."""
    op, rest = args[0], args[1:]
    call = lambda o, a, wait=900: pc_call(o, a, wait, target="factory")
    local = lambda p: os.path.isfile(p)
    def b64(p):
        with open(p, "rb") as fh:
            return base64.b64encode(fh.read()).decode("ascii")
    if op in ("study", "part4"):
        name = "tender_study" if op == "study" else "part4"
        src = rest[0]
        return call(name, {"b64": b64(src), "name": os.path.basename(src)} if local(src) else {"path": src})
    if op in ("build", "official"):
        source, cfg, templates, out = rest[:4]
        with open(cfg, encoding="utf-8") as fh:
            args2 = {"source": source, "config": json.load(fh), "templates": templates, "out": out, "pdf": flag(rest, "--pdf")}
        if op == "official":
            args2["decision"] = option(rest, "--decision") or sys.exit("--decision لازم (رقم طلب المدير أو تاريخ قراره)")
            args2["archive"] = flag(rest, "--archive")
            return call("tender_official", args2, wait=3700)
        return call("tender_build", args2)
    if op == "check":
        r = call("tender_check", {"path": rest[0]})
        if isinstance(r, dict) and r.get("check_summary"):
            print(r["check_summary"], file=sys.stderr)
        return r
    if op == "office":
        extra = option(rest, "--json")
        a = json.loads(extra) if extra else {}
        a["op"] = rest[0]
        if len(rest) > 1 and not rest[1].startswith("--"):
            a["path"] = rest[1]
        return call("office", a)
    if op == "get":
        data = call("get", {"path": rest[0]})
        out = rest[1] if len(rest) > 1 else os.path.basename(rest[0].replace("\\", "/"))
        with open(out, "wb") as fh:
            fh.write(base64.b64decode(data["b64"]))
        return {"saved": out}
    if op == "put":
        return call("put", {"path": rest[1], "b64": b64(rest[0])})
    simple = {"status": lambda: {}, "roots": lambda: {}, "ls": lambda: {"path": rest[0]}, "mkdir": lambda: {"path": rest[0]},
              "install": lambda: {"name": rest[0]}, "sync_code": lambda: {}}
    if op not in simple:
        sys.exit("أمر fx غير معروف: " + op)
    return call(op, simple[op](), wait=3700 if op in ("install", "sync_code") else 900)


def pc_main(args):
    op, rest = args[0], args[1:]
    if op == "get":
        data = pc_call("get", {"path": rest[0]})
        out = rest[1] if len(rest) > 1 else data["name"]
        with open(out, "wb") as fh:
            fh.write(base64.b64decode(data["b64"]))
        return {"saved": out, "from": data["path"]}
    if op == "put":
        with open(rest[0], "rb") as fh:
            b64 = base64.b64encode(fh.read()).decode("ascii")
        return pc_call("put", {"path": rest[1], "b64": b64})
    if op == "screenshot":
        data = pc_call("screenshot", {})
        out = rest[0] if rest else "screen.png"
        with open(out, "wb") as fh:
            fh.write(base64.b64decode(data["b64"]))
        return {"saved": out}
    if op == "update":
        return pc_update(rest)
    if op == "office":
        extra = option(rest, "--json")
        args = json.loads(extra) if extra else {}
        args["op"] = rest[0]
        # المسار اختياري: أوامر مثل pdf_merge تاخذ paths وout بـ --json
        if len(rest) > 1:
            args["path"] = rest[1]
        return pc_call("office", args)
    if op == "open_url":
        return pc_call("open_url", {"url": rest[0]})
    if op == "tender":
        dry = flag(rest, "--dry")
        src = rest[0]
        if os.path.isfile(src):
            with open(src, "rb") as fh:
                b64 = base64.b64encode(fh.read()).decode("ascii")
            return pc_call("tender", {"b64": b64, "name": os.path.basename(src), "dry": dry}, wait=900)
        return pc_call("tender", {"path": src, "dry": dry}, wait=900)
    simple = {
        "roots": lambda: {}, "ls": lambda: {"path": rest[0]},
        "find": lambda: {"path": rest[0], "pattern": rest[1] if len(rest) > 1 else "*"},
        "mkdir": lambda: {"path": rest[0]}, "copy": lambda: {"from": rest[0], "to": rest[1]},
        "pdf": lambda: {"path": rest[0], "out": rest[1] if len(rest) > 1 else ""},
        "print": lambda: {"path": rest[0]}, "check": lambda: {"path": rest[0]},
        "docs": lambda: {"days": rest[0] if rest else "30"},
        "status": lambda: {}, "printers": lambda: {}, "clear_queue": lambda: {}, "close_word": lambda: {},
        "log": lambda: {"lines": rest[0] if rest else "80"},
        "zip": lambda: {"path": rest[0], "out": rest[1] if len(rest) > 1 else ""},
        "install": lambda: {"name": rest[0]}, "default_printer": lambda: {"name": rest[0]},
        "wake_time": lambda: {"time": rest[0]},
    }
    if op not in simple:
        sys.exit("أمر pc غير معروف: " + op)
    return pc_call(op, simple[op]())


def pc_update(rest):
    key = os.environ.get("UPDATE_KEY")
    if not key:
        sys.exit("UPDATE_KEY لازم يكون بالبيئة (نفس رمز التحديث اللي انكتب وقت تنصيب اللابتوب)")
    notes = option(rest, "--notes") or ""
    sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "laptop"))
    import package
    ver = package.version()
    zpath = package.update_zip()
    sha = package.sha256_file(zpath)
    roots = pc_call("roots", {})
    if not roots.get("data"):
        sys.exit("مجلد المصنع مو مضبوط باللابتوب")
    target = roots["data"].rstrip("\\") + "\\_تحديثات\\" + zpath.name
    with open(zpath, "rb") as fh:
        pc_call("put", {"path": target, "b64": base64.b64encode(fh.read()).decode("ascii")})
    print("📦 انحط %s باللابتوب؛ هسه ينتظر موافقتك بتلغرام" % zpath.name, file=sys.stderr)
    return pc_call("update", {"version": ver, "notes": notes[:300], "file": target,
                              "sha256": sha, "sig": package.sign(key, ver, sha)})


def local_check(folder, expect=None):
    """المدقق (tender_engine check) على مجلد بهالجهاز."""
    factory = os.path.join(os.path.dirname(os.path.abspath(__file__)), "laptop", "factory")
    if factory not in sys.path:
        sys.path.insert(0, factory)
    from engine import checker
    r = checker.check(folder, expect, os.environ.get("AQSA_FACTORY_DATA") or None)
    r["summary"] = checker.summary_ar(r)
    return r


def flag(args, name):
    if name in args:
        args.remove(name)
        return True
    return False


def option(args, name):
    if name in args:
        i = args.index(name)
        value = args[i + 1]
        del args[i : i + 2]
        return value
    return None


def main(argv):
    if not argv:
        sys.exit(__doc__)
    cmd, args = argv[0], argv[1:]

    if cmd == "list":
        payload = {"action": "list"}
        if args:
            payload["status"] = args[0]
        out = call(payload)["requests"]
    elif cmd == "files":
        out = call({"action": "files", "id": args[0]})
    elif cmd == "update":
        notify = flag(args, "--notify")
        out = call({"action": "update", "id": args[0], "status": args[1],
                    "note": args[2] if len(args) > 2 else "", "notify": notify})
    elif cmd == "upload":
        rid, paths = args[0], args[1:]
        out = []
        for p in paths:
            ext = os.path.splitext(p)[1].lower()
            mime = MIME.get(ext) or mimetypes.guess_type(p)[0] or "application/octet-stream"
            with open(p, "rb") as fh:
                b64 = base64.b64encode(fh.read()).decode("ascii")
            r = call({"action": "upload", "id": rid, "name": os.path.basename(p), "mime": mime, "b64": b64})
            out.append({"name": os.path.basename(p), "file_id": r["file_id"]})
    elif cmd == "check":
        expect = option(args, "--expect")
        out = local_check(args[0], expect)
        print(out["summary"], file=sys.stderr)
        if not out["ok"]:
            print(json.dumps(out, ensure_ascii=False, indent=1))
            sys.exit(3)
    elif cmd == "deliver":
        manager = flag(args, "--manager")
        msg = option(args, "--msg") or ""
        package, fx_package = option(args, "--package"), option(args, "--fx-package")
        if package or fx_package:
            res = local_check(package) if package else fx_main(["check", fx_package])
            ok = res.get("ok") if package else (isinstance(res, dict) and res.get("send_blocked") is False)
            if not ok:
                sys.exit("الإرسال وكف — المدقق لكى غلط:\n" + str(res.get("summary") or res.get("check_summary") or res))
        out = call({"action": "deliver", "id": args[0], "message": msg, "to_manager": manager})
    elif cmd == "notify":
        out = call({"action": "notify", "target": args[0], "text": " ".join(args[1:])})
    elif cmd == "sendfile":
        msg = option(args, "--msg")
        target, paths = args[0], args[1:]
        out = []
        for i, p in enumerate(paths):
            ext = os.path.splitext(p)[1].lower()
            mime = MIME.get(ext) or mimetypes.guess_type(p)[0] or "application/octet-stream"
            with open(p, "rb") as fh:
                b64 = base64.b64encode(fh.read()).decode("ascii")
            out.append(call({"action": "sendfile", "target": target, "name": os.path.basename(p), "mime": mime,
                             "b64": b64, "caption": msg if i == 0 and msg else ""}))
    elif cmd == "tenders":
        push = option(args, "--push")
        with open(args[0], encoding="utf-8") as fh:
            data = json.load(fh)
        out = call({"action": "tenders_sync", "tenders": data.get("tenders", []),
                    "brief": data.get("brief"), "push": push or False})
    elif cmd == "pc":
        out = pc_main(args)
    elif cmd == "fx":
        out = fx_main(args)
    elif cmd == "number":
        out = number_main(args)
    elif cmd == "ai":
        out = ai_main(args)
    elif cmd == "tenders-list":
        out = call({"action": "tenders_list"})["tenders"]
    else:
        sys.exit("أمر غير معروف: " + cmd)

    print(json.dumps(out, ensure_ascii=False, indent=2))


def http_error_text(e):
    """الوسيط يرجّع سبب الرفض بـ JSON حتى ويّا 4xx/5xx؛ نطلّعه بدل Traceback."""
    try:
        body = json.loads(e.read().decode("utf-8"))
        why = body.get("error") or body.get("message") or body
    except Exception:
        why = e.reason
    text = "الوسيط رفض (HTTP %s): %s" % (e.code, why)
    if why == "LEGACY_KV_QUEUE_DISABLED":
        text += "\nطابور اللابتوب القديم مطفي بالوسيط (LEGACY_KV_QUEUE_ENABLED مو true)، فأوامر pc ما توصل للابتوب."
    return text


if __name__ == "__main__":
    try:
        main(sys.argv[1:])
    except urllib.error.HTTPError as e:
        sys.exit(http_error_text(e))
