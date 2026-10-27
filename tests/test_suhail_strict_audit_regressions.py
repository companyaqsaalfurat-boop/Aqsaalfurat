"""Adversarial regression tests for AQ-03 through AQ-08, synthetic-only."""
import importlib.util
import json
import os
from pathlib import Path
import sqlite3
from contextlib import closing
import sys
import tempfile
import unittest
from unittest.mock import patch
import zipfile
from docx import Document

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/"bot/laptop/factory"))
import tender_part4_fill as filler
import tender_proposal_complete as proposal

def load(rel, name):
    spec=importlib.util.spec_from_file_location(name,ROOT/rel)
    mod=importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod
factory=load("scripts/suhail_tender_prepare_factory.py","factory_security")
router=load("scripts/suhail_tender_ai_router.py","router_security")

def review():
    sha="a"*64
    return {"kind":"suhail_tender_compiler_evidence_review","schema_version":2,
    "status":"draft_requires_human_review","tender_id":"TEN1","company_id":"CO1",
    "part_four":{"rows":[{"boq_id":"BOQ-1","description":"كيبل",
                        "quantity":"12.5","unit":"متر",
                        "source_match_status":"exact_candidate_needs_human_review",
                        "document_page_ref":"DOC#sheet:row:1",
                        "source_file_sha256":sha}]},
    "source_evidence":[{"ref":"DOC","sha256":sha}],
    "source_reconciliation":{"source_rows":1,"mapped_rows":1,"extra_rows":0,"missing_rows":0,"differences":[]},
    "factory_handoff":{"status":"not_authorized"}}
HEADER=["رقم الفقرة","رقم الفقرة","وصف الفقرة","الوحدة","الكمية",
        "السعر رقما","السعر كتابة","مبلغ الفقرة رقما","مبلغ الفقرة كتابة"]
def template(path, modified=False):
    doc=Document();tab=doc.add_table(rows=3,cols=9)
    for col,title in enumerate(HEADER):
        tab.cell(0,col).text = ("مدة التنفيذ بالأيام" if modified and col==5 else
                                "اسم المسؤول" if modified and col==7 else title)
    tab.cell(2,0).text="المجموع"
    doc.sections[0].different_first_page_header_footer=True
    doc.settings.odd_and_even_pages_header_footer=True
    doc.save(path)

class AuditSecurity(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.d=Path(self.tmp.name)

    def test_AQ03_wrong_money_headers_refused(self):
        src=self.d/"bad.docx";template(src,True)
        with self.assertRaisesRegex(filler.Refused,"template_fingerprint_not_unique"):
            filler.make_draft(src,review(),"works_boq",self.d/"out.docx")

    def test_AQ03_valid_template_keeps_columns(self):
        src=self.d/"ok.docx";template(src)
        output=self.d/"out.docx"
        filler.make_draft(src,review(),"works_boq",output)
        self.assertEqual(Document(output).tables[0].cell(1,2).text,"كيبل")

    def test_AQ05_single_quote_external_relationship_rejected(self):
        src=self.d/"base.docx";template(src)
        dangerous=self.d/"external.docx"
        with zipfile.ZipFile(src) as inp, zipfile.ZipFile(dangerous,"w") as out:
            for part in inp.infolist():
                out.writestr(part,inp.read(part))
            out.writestr("word/_rels/new.rels",
               b"""<?xml version='1.0' encoding='UTF-8'?><Relationships xmlns='http://schemas.openxmlformats.org/package/2006/relationships'><Relationship Id='rId99' Type='http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink' Target='https://evil.example/' TargetMode='External'/></Relationships>""")
        with self.assertRaisesRegex(filler.Refused,"external_docx_relationship"):
            filler.check_docx(dangerous)

    def test_AQ06_draft_banner_first_and_even_pages(self):
        src=self.d/"ok.docx";template(src)
        out=self.d/"out.docx";filler.make_draft(src,review(),"works_boq",out)
        doc=Document(out);section=doc.sections[0]
        for slot in ("header","first_page_header","even_page_header",
                     "footer","first_page_footer","even_page_footer"):
            obj=getattr(section,slot)
            self.assertTrue(any("مسودة مراجعة" in p.text for p in obj.paragraphs),slot)

    def test_AQ04_recipe_traversal_rejected(self):
        base=self.d/"snapshot";(base/"الجهات").mkdir(parents=True)
        (base/"الشركات.json").write_text(json.dumps({"COMP":{}}),encoding="utf8")
        for malicious in ("../../external","..\\evil","abc/def","../"):
            with self.assertRaisesRegex(factory.Unsafe,"unsafe_entity_recipe_name"):
                factory.sanitize_snapshot(base,self.d/"output", "COMP",malicious)

    def test_AQ02_review_conflicts_cannot_produce_word(self):
        src=self.d/"ok.docx";template(src)
        corrupted=review()
        corrupted["source_reconciliation"]["extra_rows"]=1
        with self.assertRaisesRegex(filler.Refused,"unresolved_source_reconciliation"):
            filler.make_draft(src,corrupted,"works_boq",self.d/"blocked.docx")

    def test_AQ08_arabic_secret_rejected(self):
        base={"kind":"suhail_human_reviewed_ai_triage",
        "reviewed_for_external_ai":True,"tender_id":"T1","company_id":"C1","issue_code":"normal",
        "evidence_excerpts":[{"source_ref":"DOC:p2","text":"كلمة مرور: 123456"}]}
        config={"providers":{"openai_economy":{"model":"test-economy","usd_per_million_input":1,
        "usd_per_million_output":2}},"opus_issue_codes":[]}
        with self.assertRaisesRegex(router.Refused,"sensitive_or_oversize_excerpt"):
            router.route(config,base)

    def test_AQ07_budget_overrun_suspends_future_spending(self):
        config={"providers":{"openai_economy":{"model":"test-economy","usd_per_million_input":1,
        "usd_per_million_output":2}},"opus_issue_codes":[],"max_output_tokens":100,
        "monthly_budget_micro_usd":50000,"tender_budget_micro_usd":20000}
        triage={"kind":"suhail_human_reviewed_ai_triage","reviewed_for_external_ai":True,
        "tender_id":"T1","company_id":"C1","issue_code":"normal",
        "evidence_excerpts":[{"source_ref":"DOC:p2","text":"معلومة مناقصة تجريبية كافية للاختبار"}]}
        def mock(*_):
            return {"findings":[],"missing_information":[]},10000,2000
        ledger=self.d/"ledger.sqlite"
        with patch.dict(os.environ,{"SUHAIL_ALLOW_PAID_REVIEW":"YES"}):
            with self.assertRaisesRegex(router.Refused,"budget_suspended"):
                router.route(config,triage,ledger,True,client=mock)
            with closing(sqlite3.connect(ledger)) as con:
                state=con.execute("select state from request_costs").fetchone()[0]
            self.assertEqual(state,"budget_overrun_suspended")
            triage["issue_code"]="second_review"
            with self.assertRaisesRegex(router.Refused,"api_budget_suspended"):
                router.route(config,triage,ledger,True,client=mock)

if __name__=="__main__":
    unittest.main()
