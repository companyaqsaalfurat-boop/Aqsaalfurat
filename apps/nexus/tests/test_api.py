import importlib
import io
import os
from pathlib import Path
import tempfile

from fastapi.testclient import TestClient
import pytest

@pytest.fixture()
def setup(tmp_path, monkeypatch):
    monkeypatch.setenv("AQSA_DATA_DIR",str(tmp_path))
    monkeypatch.setenv("AQSA_ADMIN_PASSWORD","SufficientTestPassword#2026")
    import nexus.app as mod
    importlib.reload(mod)
    client=TestClient(mod.app)
    return client,mod

def auth(client, username="director",password="SufficientTestPassword#2026"):
    r=client.post("/api/login",json={"username":username,"password":password})
    assert r.status_code==200,r.text
    return {"x-csrf-token":r.json()["csrf"]}

def test_auth_and_csrf(setup):
    c,m=setup
    assert c.get("/api/bootstrap").status_code==401
    assert c.post("/api/login",json={"username":"director","password":"wrong"}).status_code==401
    h=auth(c)
    assert c.get("/api/me").json()["user"]["role"]=="director"
    assert c.post("/api/tasks",json={"title":"مثال طويل"}).status_code==403
    assert c.post("/api/tasks",json={"title":"تدقيق وثائق المشروع"},headers=h).status_code==201

def test_tenders_no_award(setup):
    c,m=setup;h=auth(c)
    r=c.post("/api/tenders",json={"code":"TEST-77","title":"تجريب مناقصة جديدة"},headers=h)
    assert r.status_code==201
    id=r.json()["id"]
    assert c.patch(f"/api/tenders/{id}",json={"status":"awarded"},headers=h).status_code==409
    assert c.patch(f"/api/tenders/{id}",json={"status":"submitted"},headers=h).status_code==409
    assert c.patch(f"/api/tenders/{id}",json={"status":"interested"},headers=h).status_code==200
    assert c.get("/api/bootstrap").json()["metrics"]["tenders"]==5

def test_tasks_and_audit(setup):
    c,m=setup;h=auth(c)
    r=c.post("/api/tasks",json={"title":"مراجعة نهائية","priority":"urgent"},headers=h)
    id=r.json()["id"]
    assert c.patch(f"/api/tasks/{id}",json={"status":"done"},headers=h).status_code==200
    assert any(x["action"]=="status_changed" and x["entity_id"]==id for x in c.get("/api/audit").json()["items"])

def test_document_upload_search_and_download(setup):
    c,m=setup;h=auth(c)
    r=c.post("/api/documents",headers=h,
       data={"title":"عقد تجريبي","expires":"2026-11-30"},
       files={"file":("contract.txt",b"alpha project witness facts\n",( "text/plain"))})
    assert r.status_code==201,r.text
    id=r.json()["id"]
    assert r.json()["extracted_chars"]>5
    assert c.get("/api/search?q=witness").json()["items"][0]["source"]==f"docs:{id}"
    assert c.get(f"/api/documents/{id}/download").content.startswith(b"alpha")
    assert c.post("/api/documents",headers=h,files={"file":("wrong.pdf",b"fake","application/pdf")}).status_code==400
    assert c.post("/api/documents",headers=h,files={"file":("shell.exe",b"fake","application/octet-stream")}).status_code==415
    r=c.post("/api/documents",headers=h,data={"title":"عقد تجريبي"},files={"file":("contract.txt",b"revision", "text/plain")})
    assert r.json()["version"]==2

def test_brain_has_grounding_and_no_fake_wins(setup):
    c,m=setup;h=auth(c)
    r=c.post("/api/brain/ask",json={"question":"شنو المناقصات المفتوحة؟"},headers=h)
    assert r.status_code==200
    assert r.json()["citations"]
    assert r.json()["mode"].startswith("محرك قواعد")
    r=c.post("/api/brain/ask",json={"question":"ليش رفضنا هاي المناقصة؟"},headers=h)
    assert "بدون سجل قرار" in r.json()["answer"]
    p=c.get("/api/bootstrap").json()["projects"][0]
    assert p["status"]=="unverified" and p["progress"]==0

def test_factory_exports(setup):
    c,m=setup;h=auth(c)
    r=c.post("/api/factory/drafts",headers=h,json={"kind":"interest","recipient":"لجنة تجريبية",
                               "subject":"إبداء رغبة أولي","instructions":"نحتاج تفاصيل المشروع"})
    assert r.status_code==201,r.text
    id=r.json()["id"]
    assert "التوقيع" in r.json()["body"]
    assert c.get(f"/api/factory/drafts/{id}/export/docx").status_code==200
    assert c.get(f"/api/factory/drafts/{id}/export/xlsx").status_code==200
    assert "حفظ PDF" in c.get(f"/api/factory/drafts/{id}/export/html").text

def test_approval_separation(setup):
    c,m=setup;h=auth(c)
    r=c.post("/api/approvals",json={"action":"tender_submit","subject":"فحص ملف تجريبي"},headers=h)
    assert r.status_code==201
    id=r.json()["id"]
    assert c.post(f"/api/approvals/{id}/approved",headers=h).status_code==409
    with m.db() as con:
        con.execute("INSERT INTO users(username,full_name,role,password_hash) VALUES(?,?,?,?)",
                    ("director2","مدير ثاني","director",m.hash_password("AnotherStrongPassword#2026")))
    c2=TestClient(m.app)
    h2=auth(c2,"director2","AnotherStrongPassword#2026")
    assert c2.post(f"/api/approvals/{id}/approved",headers=h2).status_code==200
    assert c2.post(f"/api/approvals/{id}/approved",headers=h2).status_code==409


def test_pdf_docx_xlsx_extract(setup):
    c,m=setup;h=auth(c)
    from docx import Document
    from openpyxl import Workbook
    import fitz
    doc=Document();doc.add_paragraph("verified document text")
    stream=io.BytesIO();doc.save(stream)
    r=c.post("/api/documents",headers=h,files={"file":("demo.docx",stream.getvalue(),
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document")})
    assert r.status_code==201 and r.json()["extracted_chars"]>=10
    assert c.get("/api/search?q=verified").json()["items"]
    wb=Workbook();wb.active["A1"]="spreadsheet-proof"; mem=io.BytesIO();wb.save(mem)
    r=c.post("/api/documents",headers=h,files={"file":("bill.xlsx",mem.getvalue(),
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")})
    assert r.status_code==201
    assert c.get("/api/search?q=spreadsheet-proof").json()["items"]
    pdf=fitz.open(); pg=pdf.new_page();pg.insert_text((30,40),"verified PDF text")
    buf=pdf.tobytes();pdf.close()
    r=c.post("/api/documents",headers=h,files={"file":("proof.pdf",buf,"application/pdf")})
    assert r.status_code==201
    assert c.get("/api/search?q=PDF text").json()["items"]

def test_employee_writes_blocked(setup):
    c,m=setup;h=auth(c)
    with m.db() as con:
        con.execute("INSERT INTO users(username,full_name,role,password_hash) VALUES(?,?,?,?)",
                    ("employee1","موظف تجريبي","employee",m.hash_password("VeryLongTestPassword#2026")))
    e=TestClient(m.app);he=auth(e,"employee1","VeryLongTestPassword#2026")
    assert e.get("/api/bootstrap").status_code==200
    assert e.post("/api/tenders",headers=he,json={"code":"Z","title":"عمل مجهول"}).status_code==403
    assert e.post("/api/tasks",headers=he,json={"title":"لا يسمح"}).status_code==403
    assert e.patch("/api/tasks/1",headers=he,json={"status":"done"}).status_code==403
    assert e.get("/api/audit").status_code==403
    assert e.post("/api/factory/drafts",headers=he,json={"recipient":"جهة","subject":"موضوع"}).status_code==403

def test_health_exposes_no_fake_connections(setup):
    c,m=setup
    r=c.get("/api/health")
    assert r.status_code==200
    assert all(s!="connected" for s in r.json()["integrations"].values())
    assert c.get("/").status_code==200
