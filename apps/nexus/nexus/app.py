"""AQSA NEXUS: local-first, human-in-the-loop command center prototype."""
from __future__ import annotations

import base64
import hashlib
import hmac
import io
import json
import mimetypes
import os
import re
import secrets
import sqlite3
import tempfile
import time
from contextlib import contextmanager
from datetime import date, datetime, timedelta, timezone
from zoneinfo import ZoneInfo
from pathlib import Path
from typing import Annotated, Literal
from urllib.parse import quote

from fastapi import FastAPI, Request, UploadFile, File, Form, HTTPException, Depends
from fastapi.responses import HTMLResponse, JSONResponse, FileResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

BASE = Path(__file__).resolve().parent
DATA = Path(os.environ.get("AQSA_DATA_DIR", BASE.parent / "data")).resolve()
DB = DATA / "nexus.sqlite3"
FILES = DATA / "uploads"
STATIC = BASE / "static"
DATA.mkdir(parents=True, exist_ok=True)
FILES.mkdir(parents=True, exist_ok=True)
MAX_UPLOAD = 12 * 1024 * 1024
ROLES = ["director", "engineer", "accountant", "employee"]
WRITE_ROLES = {"director", "engineer"}
SENSITIVE_ACTIONS = {"tender_submit", "contract_commitment", "payment", "external_send", "delete_record"}
DATE_NOW = lambda: datetime.now(timezone.utc).replace(microsecond=0).isoformat()
LOCAL_TODAY = lambda: datetime.now(ZoneInfo("Asia/Baghdad")).date()

@contextmanager
def db():
    con = sqlite3.connect(DB, timeout=10)
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA foreign_keys=ON")
    try:
        yield con
        con.commit()
    except:
        con.rollback()
        raise
    finally:
        con.close()

def audit(con, actor, action, entity, entity_id, details=""):
    con.execute("INSERT INTO audit(actor,action,entity,entity_id,details,created_at) VALUES(?,?,?,?,?,?)",
                (actor, action, entity, entity_id, str(details)[:1500], DATE_NOW()))

def hash_password(pwd, salt=None):
    salt = salt or secrets.token_bytes(16)
    digest = hashlib.pbkdf2_hmac("sha256", pwd.encode(), salt, 310000)
    return base64.b64encode(salt).decode() + "$" + base64.b64encode(digest).decode()

def check_password(pwd, saved):
    try:
        salt, digest = saved.split("$")
        candidate = hash_password(pwd, base64.b64decode(salt)).split("$")[1]
        return hmac.compare_digest(candidate, digest)
    except Exception:
        return False

def init_db():
    with db() as con:
        con.executescript("""
        CREATE TABLE IF NOT EXISTS users(
          id INTEGER PRIMARY KEY, username TEXT UNIQUE NOT NULL,
          full_name TEXT NOT NULL, role TEXT NOT NULL, password_hash TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS sessions(
          token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id),
          csrf TEXT NOT NULL, expires INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS tenders(
          id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT NOT NULL, title TEXT NOT NULL,
          entity TEXT NOT NULL DEFAULT '', province TEXT NOT NULL DEFAULT '',
          deadline TEXT, status TEXT NOT NULL DEFAULT 'under_review',
          budget REAL, source TEXT NOT NULL DEFAULT '', source_type TEXT NOT NULL DEFAULT 'manual',
          notes TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS tasks(
          id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL,
          owner TEXT NOT NULL DEFAULT 'غير محدد', due TEXT, priority TEXT NOT NULL DEFAULT 'normal',
          status TEXT NOT NULL DEFAULT 'open', tender_id INTEGER REFERENCES tenders(id),
          created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS projects(
          id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, location TEXT NOT NULL DEFAULT '',
          status TEXT NOT NULL DEFAULT 'unverified',
          progress INTEGER NOT NULL DEFAULT 0, evidence TEXT NOT NULL DEFAULT 'manual',
          note TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS docs(
          id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, filename TEXT NOT NULL,
          stored_name TEXT NOT NULL UNIQUE, sha256 TEXT NOT NULL,
          mime TEXT NOT NULL, size INTEGER NOT NULL, extracted TEXT NOT NULL,
          expires TEXT, source TEXT NOT NULL DEFAULT 'upload', version INTEGER NOT NULL DEFAULT 1,
          created_at TEXT NOT NULL, uploaded_by TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS approvals(
          id INTEGER PRIMARY KEY AUTOINCREMENT, action TEXT NOT NULL,
          subject TEXT NOT NULL, payload TEXT NOT NULL DEFAULT '{}',
          status TEXT NOT NULL DEFAULT 'pending', requested_by TEXT NOT NULL,
          decided_by TEXT, decided_at TEXT, created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS drafts(
          id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, recipient TEXT NOT NULL,
          subject TEXT NOT NULL, body TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'draft',
          created_by TEXT NOT NULL, created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS audit(
          id INTEGER PRIMARY KEY AUTOINCREMENT, actor TEXT NOT NULL,
          action TEXT NOT NULL, entity TEXT NOT NULL, entity_id INTEGER NOT NULL,
          details TEXT, created_at TEXT NOT NULL
        );
        """)
        if not con.execute("SELECT 1 FROM users LIMIT 1").fetchone():
            pwd = os.environ.get("AQSA_ADMIN_PASSWORD")
            pwfile = DATA / "first_run_password.txt"
            if not pwd:
                pwd = secrets.token_urlsafe(16)
                pwfile.write_text("اسم المستخدم: director\nكلمة المرور المؤقتة: "+pwd+"\n", encoding="utf-8")
                try: os.chmod(pwfile, 0o600)
                except OSError: pass
            con.execute("INSERT INTO users(username,full_name,role,password_hash) VALUES(?,?,?,?)",
                        ("director", "المدير", "director", hash_password(pwd)))
        if not con.execute("SELECT 1 FROM tenders LIMIT 1").fetchone():
            today = DATE_NOW()
            seed = [
                ("LMD-13", "ملفات دعوة قابلو مبروم", "مرجع أرشيف مرفق", "غير محددة", None,
                 "archived", None, "مناقصات/LMD-13_قابلو_مبروم_اقصى_الفرات",
                 "archive_manifest", "وجود وثائق عروض فنية وتجارية؛ لا توجد نتيجة إحالة مؤكدة."),
                ("LMD-16", "ملفات دعوة أسلاك ألمنيوم ونحاس", "مرجع أرشيف مرفق", "غير محددة", None,
                 "archived", None, "مناقصات/LMD-16_اسلاك_المنيوم_ونحاس_اقصى_الفرات_(سعر_قديم)",
                 "archive_manifest", "الأرشيف يسمي السعر قديماً؛ لا يُستعمل كتسعير حالي."),
                ("3/2026", "وثائق مناقصة المرمر", "معهد التدريب النفطي", "كركوك", "2026-10-01",
                 "archived", None, "مناقصات/مناقصة_المرمر_3-2026_اقصى_الفرات",
                 "archive_manifest", "وجود ضمان وعروض لا يثبت الإحالة؛ الغلق تاريخ تاريخي بالأرشيف."),
                ("DEMO-01", "فرصة تجريبية: أعمال صيانة", "جهة افتراضية", "كركوك",
                 (LOCAL_TODAY()+timedelta(days=8)).isoformat(), "under_review", 120000000,
                 "بيانات تجريبية", "demo", "فرصة تخيلية لغرض اختبار المهام والتنبيهات فقط."),
            ]
            con.executemany("""INSERT INTO tenders
              (code,title,entity,province,deadline,status,budget,source,source_type,notes,created_at,updated_at)
              VALUES(?,?,?,?,?,?,?,?,?,?,?,?)""", [(*r, today, today) for r in seed])
            con.execute("INSERT INTO tasks(title,owner,due,priority,status,created_at) VALUES(?,?,?,?,?,?)",
                        ("مراجعة المستمسكات المطلوبة لفرصة DEMO-01", "المهندس (تجريبي)",
                         (LOCAL_TODAY()+timedelta(days=3)).isoformat(),"high","open",today))
            con.execute("INSERT INTO tasks(title,owner,due,priority,status,created_at) VALUES(?,?,?,?,?,?)",
                        ("تدقيق مصادر أسعار النحاس قبل استخدامها", "الحسابات (تجريبي)",
                         (LOCAL_TODAY()-timedelta(days=1)).isoformat(),"urgent","open",today))
            con.execute("""INSERT INTO projects(title,location,status,progress,evidence,note,created_at)
                           VALUES(?,?,?,?,?,?,?)""",
                        ("المشراق — مرجع أرشيف فقط","الموقع غير موثق","unverified",0,"none",
                         "اسم مشروع مذكور بفهرس الأرشيف؛ لا يوجد إثبات حالة أو نسبة إنجاز في ZIP.",today))
            audit(con,"system","seed_demo","system",0,"ملفات أرشيف موثقة بالاسم + سجلات DEMO منفصلة")

init_db()
app = FastAPI(title="AQSA NEXUS Local MVP", version="0.1.0")
app.mount("/static", StaticFiles(directory=STATIC), name="static")
@app.middleware("http")
async def browser_security(request:Request,call_next):
    response=await call_next(request)
    response.headers["X-Content-Type-Options"]="nosniff"
    response.headers["Referrer-Policy"]="no-referrer"
    response.headers["X-Frame-Options"]="DENY"
    response.headers["Permissions-Policy"]="camera=(), microphone=(), geolocation=()"
    response.headers["Cache-Control"]="no-store" if request.url.path.startswith("/api/") else "private, max-age=0"
    return response
FAILS = {}

def public_user(u):
    return {"id":u["id"],"username":u["username"],"name":u["full_name"],"role":u["role"]}

def current_user(request: Request):
    token=request.cookies.get("aqsa_session", "")
    if not token: raise HTTPException(401, "سجّل دخولك أولاً")
    digest=hashlib.sha256(token.encode()).hexdigest()
    with db() as con:
        s=con.execute("SELECT * FROM sessions WHERE token_hash=? AND expires>?",(digest,int(time.time()))).fetchone()
        if not s: raise HTTPException(401,"انتهت الجلسة")
        u=con.execute("SELECT * FROM users WHERE id=?",(s["user_id"],)).fetchone()
        if not u: raise HTTPException(401)
        if request.method not in ("GET","HEAD","OPTIONS"):
            if not hmac.compare_digest(request.headers.get("x-csrf-token",""),s["csrf"]):
                raise HTTPException(403,"CSRF token مطلوب")
        return dict(u) | {"csrf":s["csrf"]}

def role_check(u, allowed):
    if u["role"] not in allowed: raise HTTPException(403,"صلاحيات غير كافية")

@app.get("/", response_class=HTMLResponse)
def home():
    return (STATIC/"index.html").read_text(encoding="utf-8")

class Credentials(BaseModel):
    username: str
    password: str

@app.post("/api/login")
def login(creds:Credentials, request:Request):
    # Local preview only; deploy behind TLS+WAF+central rate limiting in production
    who=request.client.host if request.client else "unknown"
    now=time.time()
    attempts=[v for v in FAILS.get(who,[]) if now-v < 900]
    FAILS[who]=attempts
    if len(attempts)>=8: raise HTTPException(429,"محاولات كثيرة. حاول لاحقاً")
    with db() as con:
        u=con.execute("SELECT * FROM users WHERE username=?",(creds.username,)).fetchone()
        if not u or not check_password(creds.password,u["password_hash"]):
            FAILS[who].append(now)
            raise HTTPException(401,"بيانات الدخول غير صحيحة")
        FAILS.pop(who,None)
        token=secrets.token_urlsafe(32)
        csrf=secrets.token_urlsafe(24)
        con.execute("INSERT INTO sessions VALUES(?,?,?,?)",
                    (hashlib.sha256(token.encode()).hexdigest(),u["id"],csrf,int(now)+8*3600))
        audit(con,u["username"],"login","session",u["id"])
    res=JSONResponse({"user":public_user(u),"csrf":csrf})
    res.set_cookie("aqsa_session",token,max_age=8*3600,httponly=True,
                   secure=request.url.scheme=="https",samesite="strict",path="/")
    return res

@app.get("/api/me")
def me(u=Depends(current_user)):
    return {"user":public_user(u),"csrf":u["csrf"]}

@app.post("/api/logout")
def logout(request:Request,u=Depends(current_user)):
    digest=hashlib.sha256(request.cookies["aqsa_session"].encode()).hexdigest()
    with db() as con:
        con.execute("DELETE FROM sessions WHERE token_hash=?",(digest,))
        audit(con,u["username"],"logout","session",u["id"])
    res=JSONResponse({"ok":True})
    res.delete_cookie("aqsa_session")
    return res

def all_rows(con,q,args=()):
    return [dict(r) for r in con.execute(q,args).fetchall()]

def safe_status(s):
    if s not in {"under_review","interested","preparing","archived","withdrawn","submitted","awarded"}:
        raise HTTPException(400,"حالة غير مدعومة")
    return s

@app.get("/api/bootstrap")
def bootstrap(u=Depends(current_user)):
    with db() as con:
        tenders=all_rows(con,"SELECT * FROM tenders ORDER BY id DESC")
        tasks=all_rows(con,"SELECT * FROM tasks ORDER BY CASE priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 ELSE 2 END, id DESC")
        projects=all_rows(con,"SELECT * FROM projects ORDER BY id DESC")
        docs=all_rows(con,"SELECT id,title,filename,sha256,size,source,expires,version,created_at,uploaded_by FROM docs ORDER BY id DESC")
        approvals=all_rows(con,"SELECT * FROM approvals ORDER BY id DESC LIMIT 50")
        drafts=all_rows(con,"SELECT * FROM drafts ORDER BY id DESC LIMIT 50")
        activities=all_rows(con,"SELECT * FROM audit ORDER BY id DESC LIMIT 30")
        today=LOCAL_TODAY()
        urgent=[t for t in tasks if t["status"]!="done" and t["due"] and t["due"]<today.isoformat()]
        due=[t for t in tenders if t["source_type"]!="archive_manifest" and t["status"] in ("under_review","interested","preparing") and t["deadline"] and today.isoformat()<=t["deadline"]<=(today+timedelta(days=7)).isoformat()]
        warnings=[{"title":"مهمة متأخرة: "+t["title"],"severity":"high","source":"task:"+str(t["id"])} for t in urgent]
        warnings += [{"title":"غلق قريب: "+t["title"],"severity":"medium","source":"tender:"+str(t["id"])} for t in due]
        warnings += [{"title":"المشراق: الحالة ونسبة الإنجاز غير موثقتين","severity":"info","source":"archive:index"}] if any(x["status"]=="unverified" for x in projects) else []
        return {"user":public_user(u),"tenders":tenders,"tasks":tasks,"projects":projects,"docs":docs,
                "approvals":approvals,"drafts":drafts,"activities":activities,"alerts":warnings,
                "metrics":{"tenders":len(tenders),"open_tenders":sum(t["status"] in ("under_review","interested","preparing") for t in tenders),
                           "pending_tasks":sum(t["status"]!="done" for t in tasks),"overdue_tasks":len(urgent),
                           "pending_approvals":sum(a["status"]=="pending" for a in approvals),
                           "verified_projects":sum(x["status"]=="active" and x["evidence"]=="documented" for x in projects),
                           "documents":len(docs)},
                "disclaimer":"سجلات الأرشيف مرجع ملفات، وليست إثبات إحالة أو فوز؛ وفرصة DEMO-01 بيانات تجريبية."}

class TenderIn(BaseModel):
    code:str=Field(min_length=1,max_length=80)
    title:str=Field(min_length=2,max_length=250)
    entity:str=Field(default="",max_length=250)
    province:str=Field(default="",max_length=100)
    deadline:date|None=None
    budget:float|None=Field(default=None,ge=0)
    source:str=Field(default="",max_length=400)
    notes:str=Field(default="",max_length=1600)
    status:str="under_review"

@app.post("/api/tenders",status_code=201)
def new_tender(payload:TenderIn,u=Depends(current_user)):
    role_check(u,WRITE_ROLES)
    if payload.status in ("submitted","awarded"):
        raise HTTPException(409,"الإرسال والإحالة لا يُسجلان مباشرة؛ يحتاجان تحققاً وموافقة")
    safe_status(payload.status)
    with db() as con:
        now=DATE_NOW()
        cur=con.execute("""INSERT INTO tenders
          (code,title,entity,province,deadline,status,budget,source,source_type,notes,created_at,updated_at)
          VALUES(?,?,?,?,?,?,?,?,?,?,?,?)""",
            (payload.code,payload.title,payload.entity,payload.province,str(payload.deadline) if payload.deadline else None,
             payload.status,payload.budget,payload.source,"manual",payload.notes,now,now))
        audit(con,u["username"],"created","tender",cur.lastrowid,payload.code)
        return {"id":cur.lastrowid}

class StatusUpdate(BaseModel):
    status:str

@app.patch("/api/tenders/{id}")
def update_tender(id:int,payload:StatusUpdate,u=Depends(current_user)):
    role_check(u,WRITE_ROLES)
    safe_status(payload.status)
    if payload.status in ("submitted","awarded"):
        raise HTTPException(409,"لا تسجل الإرسال أو الإحالة دون أدلة وموافقة مستقلة")
    with db() as con:
        old=con.execute("SELECT id FROM tenders WHERE id=?",(id,)).fetchone()
        if not old: raise HTTPException(404)
        con.execute("UPDATE tenders SET status=?,updated_at=? WHERE id=?",(payload.status,DATE_NOW(),id))
        audit(con,u["username"],"status_changed","tender",id,payload.status)
    return {"ok":True}

class TaskIn(BaseModel):
    title:str=Field(min_length=3,max_length=250)
    owner:str=Field(default="غير محدد",max_length=120)
    due:date|None=None
    priority:Literal["normal","high","urgent"]="normal"
    tender_id:int|None=None

@app.post("/api/tasks",status_code=201)
def add_task(payload:TaskIn,u=Depends(current_user)):
    role_check(u,WRITE_ROLES)
    with db() as con:
        if payload.tender_id and not con.execute("SELECT 1 FROM tenders WHERE id=?",(payload.tender_id,)).fetchone():
            raise HTTPException(400,"المناقصة غير موجودة")
        cur=con.execute("INSERT INTO tasks(title,owner,due,priority,status,tender_id,created_at) VALUES(?,?,?,?,?,?,?)",
                        (payload.title,payload.owner,str(payload.due) if payload.due else None,payload.priority,"open",payload.tender_id,DATE_NOW()))
        audit(con,u["username"],"created","task",cur.lastrowid,payload.title)
        return {"id":cur.lastrowid}

@app.patch("/api/tasks/{id}")
def task_status(id:int,payload:StatusUpdate,u=Depends(current_user)):
    role_check(u,WRITE_ROLES)
    if payload.status not in ("open","working","done"): raise HTTPException(400)
    with db() as con:
        if not con.execute("SELECT id FROM tasks WHERE id=?",(id,)).fetchone():raise HTTPException(404)
        con.execute("UPDATE tasks SET status=? WHERE id=?",(payload.status,id))
        audit(con,u["username"],"status_changed","task",id,payload.status)
    return {"ok":True}

class ApprovalIn(BaseModel):
    action:str
    subject:str=Field(min_length=3,max_length=200)
    payload:dict=Field(default_factory=dict)

@app.post("/api/approvals",status_code=201)
def request_approval(p:ApprovalIn,u=Depends(current_user)):
    if p.action not in SENSITIVE_ACTIONS: raise HTTPException(400,"إجراء غير مسموح")
    with db() as con:
        cur=con.execute("INSERT INTO approvals(action,subject,payload,status,requested_by,created_at) VALUES(?,?,?,?,?,?)",
                        (p.action,p.subject,json.dumps(p.payload,ensure_ascii=False),"pending",u["username"],DATE_NOW()))
        audit(con,u["username"],"requested","approval",cur.lastrowid,p.action)
        return {"id":cur.lastrowid,"status":"pending"}

@app.post("/api/approvals/{id}/{decision}")
def decision(id:int,decision:str,u=Depends(current_user)):
    role_check(u,{"director"})
    if decision not in ("approved","rejected"): raise HTTPException(400)
    with db() as con:
        a=con.execute("SELECT * FROM approvals WHERE id=?",(id,)).fetchone()
        if not a: raise HTTPException(404)
        if a["status"]!="pending": raise HTTPException(409,"سبق اتخاذ القرار")
        if a["requested_by"]==u["username"]:
            raise HTTPException(409,"يجب أن يكون مقدم الطلب والموافق شخصين مختلفين")
        con.execute("UPDATE approvals SET status=?,decided_by=?,decided_at=? WHERE id=?",
                    (decision,u["username"],DATE_NOW(),id))
        audit(con,u["username"],decision,"approval",id,a["subject"])
    return {"ok":True,"note":"قرار الموافقة مسجل فقط؛ لا يوجد تكامل إرسال خارجي في النموذج"}

ALLOWED_EXT={".pdf": "application/pdf",".docx":"application/vnd.openxmlformats-officedocument.wordprocessingml.document",
             ".xlsx":"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",".txt":"text/plain"}
def extract_text(ext,data):
    try:
        if ext==".txt":return data.decode("utf-8",errors="replace")[:100000]
        if ext==".pdf":
            import fitz
            doc=fitz.open(stream=data,filetype="pdf")
            if len(doc)>200: raise ValueError("حد الصفحات 200")
            text="\n".join(p.get_text() for p in doc)[:100000]
            doc.close()
            return text or "[PDF مصوّر أو بدون طبقة نص؛ يحتاج OCR مرخصاً لاحقاً]"
        if ext==".docx":
            from docx import Document
            d=Document(io.BytesIO(data))
            return ("\n".join(p.text for p in d.paragraphs)+"\n"+"\n".join(
                " | ".join(c.text for c in row.cells) for t in d.tables for row in t.rows))[:100000]
        if ext==".xlsx":
            from openpyxl import load_workbook
            wb=load_workbook(io.BytesIO(data),read_only=True,data_only=True)
            lines=[]
            for sheet in wb:
                lines.append("ورقة: "+sheet.title)
                for i,row in enumerate(sheet.iter_rows(values_only=True)):
                    if i>=1000:break
                    lines.append(" | ".join(str(x) if x is not None else "" for x in row[:30]))
            wb.close()
            return "\n".join(lines)[:100000]
    except Exception as e:
        return "[تعذر استخراج النص: "+type(e).__name__+"؛ احتُفظ بالملف الأصلي]"
    return ""

@app.post("/api/documents",status_code=201)
async def upload_document(file:UploadFile=File(...),title:str=Form(""),expires:str=Form(""),u=Depends(current_user)):
    role_check(u,WRITE_ROLES)
    name=Path(file.filename or "").name[:200]
    ext=Path(name).suffix.lower()
    if ext not in ALLOWED_EXT: raise HTTPException(415,"يدعم PDF, DOCX, XLSX, TXT فقط")
    if expires:
        try:date.fromisoformat(expires)
        except ValueError: raise HTTPException(400,"تاريخ غير صالح")
    contents=await file.read(MAX_UPLOAD+1)
    if len(contents)>MAX_UPLOAD:raise HTTPException(413,"الحد 12MB")
    if ext==".pdf" and not contents.startswith(b"%PDF"):raise HTTPException(400,"ملف PDF غير صالح")
    if ext in {".docx",".xlsx"} and not contents.startswith(b"PK"):raise HTTPException(400,"ملف Office غير صالح")
    if not contents: raise HTTPException(400,"ملف فارغ")
    # Random server-owned identifier; no user path ever becomes filesystem path.
    stored=secrets.token_hex(18)+ext
    (FILES/stored).write_bytes(contents)
    checksum=hashlib.sha256(contents).hexdigest()
    extracted=extract_text(ext,contents)
    with db() as con:
        prev=con.execute("SELECT MAX(version) AS v FROM docs WHERE title=?",(title or name,)).fetchone()
        version=(prev["v"] or 0)+1
        cur=con.execute("""INSERT INTO docs
          (title,filename,stored_name,sha256,mime,size,extracted,expires,source,version,created_at,uploaded_by)
          VALUES(?,?,?,?,?,?,?,?,?,?,?,?)""",
          (title or name,name,stored,checksum,ALLOWED_EXT[ext],len(contents),extracted,expires or None,
           "local_upload",version,DATE_NOW(),u["username"]))
        audit(con,u["username"],"uploaded","document",cur.lastrowid,name)
        return {"id":cur.lastrowid,"sha256":checksum,"extracted_chars":len(extracted),"version":version}

@app.get("/api/documents/{id}/download")
def download(id:int,u=Depends(current_user)):
    with db() as con:
        d=con.execute("SELECT * FROM docs WHERE id=?",(id,)).fetchone()
        if not d: raise HTTPException(404)
        file_path=FILES/d["stored_name"]
        if not file_path.exists():raise HTTPException(404,"ملف غير موجود على القرص")
        audit(con,u["username"],"downloaded","document",id,d["filename"])
        return FileResponse(file_path,media_type="application/octet-stream",filename=d["filename"],
                            headers={"Cache-Control":"no-store","X-Content-Type-Options":"nosniff"})

@app.get("/api/search")
def search(q:str="",u=Depends(current_user)):
    q=q.strip()[:100]
    if len(q)<2:return {"items":[]}
    like="%"+q.replace("%","\\%").replace("_","\\_")+"%"
    out=[]
    with db() as con:
        for table,fields,kind in [
            ("tenders","code || ' ' || title || ' ' || notes || ' ' || source","مناقصة"),
            ("tasks","title || ' ' || owner","مهمة"),
            ("projects","title || ' ' || note","مشروع"),
            ("docs","title || ' ' || filename || ' ' || extracted","وثيقة")]:
            for x in con.execute(f"SELECT * FROM {table} WHERE {fields} LIKE ? ESCAPE '\\' ORDER BY id DESC LIMIT 15",(like,)):
                rec=dict(x)
                sample=rec.get("extracted") or rec.get("notes") or rec.get("note") or ""
                out.append({"type":kind,"id":rec["id"],"title":rec["title"],"snippet":str(sample)[:240],
                            "source":f"{table}:{rec['id']}","download":f"/api/documents/{rec['id']}/download" if table=="docs" else None})
    return {"items":out[:50]}

class Ask(BaseModel):
    question:str=Field(min_length=2,max_length=800)
@app.post("/api/brain/ask")
def brain_ask(p:Ask,u=Depends(current_user)):
    q=p.question.strip()
    low=q.lower()
    with db() as con:
        citations=[]
        lines=[]
        if any(w in low for w in ("مستمسك","وثيق","تنتهي","صلاحية")):
            docs=all_rows(con,"SELECT id,title,expires FROM docs WHERE expires IS NOT NULL ORDER BY expires LIMIT 15")
            soon=[d for d in docs if d["expires"]<=(LOCAL_TODAY()+timedelta(days=30)).isoformat()]
            if soon:
                lines=[f"• {d['title']}: {d['expires']}" for d in soon]
                citations=[{"label":f"الوثيقة #{d['id']}","source":f"docs:{d['id']}"} for d in soon]
            else:lines=["لا توجد تواريخ صلاحية موثقة خلال 30 يومًا في قاعدة البيانات المحلية."]
        elif any(w in low for w in ("ليش","رفض","قرار")):
            lines=["ما أگدر أنسب سبب رفض أو قرار للشركة بدون سجل قرار موثّق. ابحث عن المحضر أو الكتاب وارفعه للأرشيف."]
        elif any(w in low for w in ("مناقصة","مناقصات","فرص","تناسبنا")):
            rows=all_rows(con,"SELECT id,code,title,deadline,source_type,status FROM tenders WHERE status IN ('under_review','interested','preparing') ORDER BY deadline")
            if rows:
                lines=[f"• {x['code']} — {x['title']} (غلق: {x['deadline'] or 'غير معروف'})"+(" [تجريبي]" if x["source_type"]=="demo" else "") for x in rows]
                citations=[{"label":f"سجل مناقصة {x['code']}","source":f"tenders:{x['id']}"} for x in rows]
                lines.append("ترشيح الملاءمة الفعلي يتطلب شهادات تصنيف الشركة والسيولة والشروط والمستندات الحديثة.")
            else:lines=["ماكو فرصة مفتوحة موثقة بالبيانات الحالية."]
        elif any(w in low for w in ("المشراق","مشروع","انجاز","إنجاز")):
            projects=all_rows(con,"SELECT * FROM projects ORDER BY id")
            lines=[f"• {x['title']}: الحالة {x['status']}، نسبة الإنجاز {x['progress']}٪ (مصدر: {x['evidence']}). {x['note']}" for x in projects] or ["لا توجد مشاريع مسجلة."]
            citations=[{"label":f"سجل مشروع #{x['id']}","source":f"projects:{x['id']}"} for x in projects]
        elif any(w in low for w in ("تأخير","مهام","متأخر","عليّ")):
            tasks=all_rows(con,"SELECT * FROM tasks WHERE status != 'done' ORDER BY due")
            lines=[f"• {x['title']} — المسؤول: {x['owner']}، الموعد: {x['due'] or 'غير محدد'}" for x in tasks] or ["لا توجد مهام مفتوحة."]
            citations=[{"label":f"مهمة #{x['id']}","source":f"tasks:{x['id']}"} for x in tasks]
        else:
            lines=["أگدر أجاوب استعلامات المناقصات والمهام والمشاريع وصلاحية المستمسكات من البيانات المحلية. ما عندي اتصال بنموذج لغوي خارجي بهذا الإصدار."]
        return {"answer":"\n".join(lines),
                "confidence":"محدودة — تعتمد فقط على البيانات المحلية، دون تحقق خارجي",
                "citations":citations, "mode":"محرك قواعد محلي، وليس وكيل LLM"}

class DraftIn(BaseModel):
    kind:Literal["letter","apology","interest","memo"]="letter"
    recipient:str=Field(min_length=2,max_length=180)
    subject:str=Field(min_length=2,max_length=220)
    instructions:str=Field(default="",max_length=2500)

@app.post("/api/factory/drafts",status_code=201)
def make_draft(p:DraftIn,u=Depends(current_user)):
    role_check(u,WRITE_ROLES)
    starters={"letter":"نود إعلامكم بشأن الموضوع أعلاه،","apology":"نعتذر عن عدم التمكن من المشاركة في الموضوع المذكور أعلاه،",
              "interest":"نبدي رغبتنا الأولية في المشاركة بالموضوع المشار إليه أعلاه،",
              "memo":"نرفع إلى حضرتكم هذه المذكرة بشأن الموضوع المشار إليه،"}
    text=(f"إلى / {p.recipient}\nالموضوع / {p.subject}\n\nتحية طيبة...\n\n"
          f"{starters[p.kind]}\n"
          + (f"\nالتفاصيل الواردة من طالب المسودة:\n{p.instructions.strip()}\n" if p.instructions.strip() else "\n[تُستكمل تفاصيل الكتاب بعد تدقيق المتطلبات والمرفقات]\n")
          +"\nيرجى الاطلاع واتخاذ ما ترونه مناسباً.\n\nمع التقدير...\n\n"
           "[اسم المخوّل بالتوقيع يُستكمل بعد المراجعة]\n[التاريخ والعدد والختم لا تُضاف آلياً]")
    with db() as con:
        cur=con.execute("INSERT INTO drafts(kind,recipient,subject,body,created_by,created_at) VALUES(?,?,?,?,?,?)",
                        (p.kind,p.recipient,p.subject,text,u["username"],DATE_NOW()))
        audit(con,u["username"],"draft_created","draft",cur.lastrowid,p.subject)
        return {"id":cur.lastrowid,"body":text,"status":"draft","note":"مسودة غير معتمدة، لا تُرسل ولا تُوقّع تلقائياً"}

@app.get("/api/factory/drafts/{id}/export/{fmt}")
def export_draft(id:int,fmt:str,u=Depends(current_user)):
    if fmt not in ("docx","xlsx","html"):raise HTTPException(400)
    with db() as con:
        d=con.execute("SELECT * FROM drafts WHERE id=?",(id,)).fetchone()
        if not d:raise HTTPException(404)
        title=d["subject"]; body=d["body"]
        audit(con,u["username"],"export_draft","draft",id,fmt)
    if fmt=="html":
        from html import escape
        html=f"""<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="utf-8">
        <title>{escape(title)}</title><style>body{{font:18px/2 Tahoma,Arial;margin:10%}}
        pre{{white-space:pre-wrap;font:inherit}}small{{color:#9a4b30}}@media print{{button{{display:none}}}}</style></head>
        <body><button onclick="window.print()">طباعة / حفظ PDF</button><h2>مسودة للمراجعة فقط</h2>
        <pre>{escape(body)}</pre><small>غير معتمد — يحتاج مراجعة وتوقيع المخوّل.</small></body></html>"""
        return HTMLResponse(html,headers={"Cache-Control":"no-store"})
    if fmt=="docx":
        from docx import Document
        from docx.enum.text import WD_ALIGN_PARAGRAPH
        from docx.shared import Pt
        doc=Document()
        for line in body.splitlines():
            paragraph=doc.add_paragraph(line)
            paragraph.alignment=WD_ALIGN_PARAGRAPH.RIGHT
            paragraph.paragraph_format.bidi=True
            for run in paragraph.runs:run.font.size=Pt(14)
        mem=io.BytesIO();doc.save(mem);mem.seek(0)
        mime="application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    else:
        from openpyxl import Workbook
        from openpyxl.styles import Alignment,Font
        wb=Workbook(); sh=wb.active;sh.title="مسودة";sh.sheet_view.rightToLeft=True
        sh.append(["الحقل","القيمة"]); sh.append(["الموضوع",title]);sh.append(["النص",body])
        sh.column_dimensions["A"].width=22;sh.column_dimensions["B"].width=90
        sh["B3"].alignment=Alignment(wrap_text=True,vertical="top")
        sh.row_dimensions[3].height=360
        for cell in sh[1]:cell.font=Font(bold=True)
        mem=io.BytesIO();wb.save(mem);mem.seek(0)
        mime="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    return StreamingResponse(mem,media_type=mime,headers={
        "Content-Disposition":f"attachment; filename*=UTF-8''{quote('aqsa-draft-'+str(id)+'.'+fmt)}",
        "Cache-Control":"no-store","X-Content-Type-Options":"nosniff"})

@app.get("/api/audit")
def audit_log(u=Depends(current_user)):
    role_check(u,{"director"})
    with db() as con:return {"items":all_rows(con,"SELECT * FROM audit ORDER BY id DESC LIMIT 300")}

@app.get("/api/health")
def health():
    return {"status":"local_mvp","integrations":{"telegram":"not_connected","drive":"not_connected",
                                                    "cloudflare":"not_connected","windows":"not_connected",
                                                    "llm":"rules_only"}}
