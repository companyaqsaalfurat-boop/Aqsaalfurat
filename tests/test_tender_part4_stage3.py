#!/usr/bin/env python3
"""Synthetic-only Stage 3 tests. No company files, paid APIs or printing."""
import importlib.util
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

from docx import Document
from openpyxl import Workbook

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "bot/laptop/factory/tender_part4_fill.py"
spec = importlib.util.spec_from_file_location("suhail_stage3", SCRIPT)
stage3 = importlib.util.module_from_spec(spec)
spec.loader.exec_module(stage3)

def review(boq_rows=1):
    hashval = "a"*64
    return {
        "schema_version": 2,
        "kind": "suhail_tender_compiler_evidence_review",
        "status": "draft_requires_human_review",
        "tender_id": "T-TEST", "company_id": "CO-TEST",
        "part_four": {"rows": [
            {"boq_id": f"BOQ-{i+1}", "description": f"مادة تجريبية {i+1}",
             "quantity": str(i+2), "unit": "قطعة",
             "document_page_ref": f"DOC-01#xlsx:sheet:تجربة:row:{i+2}",
             "source_file_sha256": hashval,
             "source_match_status": "exact_candidate_needs_human_review",
             "review_needed": True, "unit_price_iqd": None}
            for i in range(boq_rows)]},
        "source_evidence": [{"ref": "DOC-01", "sha256": hashval}],
        "factory_handoff": {"status": "not_authorized", "printed": False}
    }

def template(path, kind="works_boq", blanks=2, duplicate_header=False):
    doc = Document()
    if kind == "works_boq":
        rows = 1 + blanks + 1
        tbl = doc.add_table(rows=rows, cols=9)
        header = ["رقم الفقرة","رقم الفقرة","وصف الفقرة","الوحدة",
                  "الكمية","السعر رقما","السعر كتابة","مبلغ الفقرة رقما","مبلغ الفقرة كتابة"]
        for i, text in enumerate(header):
            tbl.cell(0,i).text = text
        tbl.cell(rows - 1, 0).text = "المجموع"
        tbl.cell(rows - 1, 8).text = "احتفظ بي"
        if duplicate_header:
            dup = doc.add_table(rows=2, cols=9)
            for i,t in enumerate(header):
                dup.cell(0,i).text=t
    else:
        tbl = doc.add_table(rows=3+blanks+1, cols=7)
        for i,t in enumerate(["بلد المنشأ","السعر الإجمالي لكل بند",
                             "وحدة السعرDDP", "الكميات والوحدات ",
                             "تاريخ التسليم","وصف السلع","رقم البند"]):
            tbl.cell(2,i).text=t
        tbl.cell(3+blanks,1).text = "السعر الإجمالي: السلع"
        tbl.cell(3,2).text = "[أدخل وحدة السعر]"
    doc.save(path)

class Stage3Tests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="suhail-stage3-test-")
        self.addCleanup(self.tmp.cleanup)
        self.folder = Path(self.tmp.name)

    def test_works_expands_rows_preserves_total_and_never_fills_price(self):
        template(self.folder/"works.docx", blanks=2)
        output=self.folder/"draft.docx"
        audit=stage3.make_draft(self.folder/"works.docx",review(5),"works_boq",output)
        doc=Document(output)
        table=doc.tables[0]
        self.assertEqual(len(table.rows),7)
        self.assertEqual(table.cell(6,0).text,"المجموع")
        self.assertEqual(table.cell(6,8).text,"احتفظ بي")
        self.assertEqual(table.cell(5,2).text,"مادة تجريبية 5")
        self.assertEqual(table.cell(5,4).text,"6")
        self.assertEqual(table.cell(5,5).text,"")
        self.assertEqual(table.cell(5,7).text,"")
        self.assertIn("مسودة مراجعة",doc.sections[0].footer.text if hasattr(doc.sections[0].footer,"text") else doc.sections[0].footer.paragraphs[0].text)
        self.assertEqual(audit["paid_model_tokens"],0)
        self.assertFalse(audit["approved"])

    def test_supply_goods_specific_columns_and_unfilled_prices(self):
        template(self.folder/"goods.docx", kind="goods_supply",blanks=2)
        out=self.folder/"goods_draft.docx"
        stage3.make_draft(self.folder/"goods.docx",review(),"goods_supply",out)
        tbl=Document(out).tables[0]
        self.assertEqual(tbl.cell(3,6).text,"BOQ-1")
        self.assertEqual(tbl.cell(3,5).text,"مادة تجريبية 1")
        self.assertEqual(tbl.cell(3,3).text,"2 قطعة")
        self.assertEqual(tbl.cell(3,2).text,"[أدخل وحدة السعر]")
        self.assertIn("السعر الإجمالي",tbl.cell(5,1).text)

    def test_unknown_or_duplicate_template_refused(self):
        template(self.folder/"a.docx",duplicate_header=True)
        with self.assertRaisesRegex(stage3.Refused,"template_fingerprint_not_unique"):
            stage3.make_draft(self.folder/"a.docx",review(),"works_boq",self.folder/"out.docx")
        template(self.folder/"b.docx",kind="goods_supply")
        with self.assertRaisesRegex(stage3.Refused,"template_fingerprint_not_unique"):
            stage3.make_draft(self.folder/"b.docx",review(),"works_boq",self.folder/"other.docx")

    def test_missing_evidence_or_reused_locator_refused(self):
        template(self.folder/"w.docx")
        payload=review()
        payload["part_four"]["rows"][0]["source_match_status"]="missing_needs_human_review"
        with self.assertRaisesRegex(stage3.Refused,"unmatched_source_row"):
            stage3.make_draft(self.folder/"w.docx",payload,"works_boq",self.folder/"o.docx")
        payload=review(2)
        payload["part_four"]["rows"][1]["document_page_ref"]=payload["part_four"]["rows"][0]["document_page_ref"]
        with self.assertRaisesRegex(stage3.Refused,"same_source_used"):
            stage3.make_draft(self.folder/"w.docx",payload,"works_boq",self.folder/"o2.docx")

    def test_never_overwrite_existing_boq_data(self):
        template(self.folder/"w.docx")
        doc=Document(self.folder/"w.docx")
        doc.tables[0].cell(1,2).text="قيم موجودة"
        doc.save(self.folder/"w.docx")
        with self.assertRaisesRegex(stage3.Refused,"form_contains_existing_values"):
            stage3.make_draft(self.folder/"w.docx",review(),"works_boq",self.folder/"bad.docx")

    @unittest.skipUnless(shutil.which("node"),"Node.js required for full offline verification")
    def test_full_cli_compiles_and_rechecks_changed_source(self):
        # Synthetic BOQ with exact structured evidence, no real company records.
        t=self.folder
        wb=Workbook()
        ws=wb.active
        ws.title="مواد"
        ws.append(["رقم البند","الوصف","الكمية","الوحدة"])
        ws.append(["BOQ-1","مادة تجريبية 1",2,"kg"])
        wb.save(t/"document.xlsx")
        example=json.loads((ROOT/"examples/suhail_tender_compiler_DEMO_ONLY.json").read_text(encoding='utf-8'))
        example["source_files"]=[{"ref":"DOC-01","path":"document.xlsx"}]
        example["tender"]["boq"]=[{"id":"BOQ-1","item_id":"MAT-1",
                                       "spec":"مادة تجريبية 1","quantity":"2","unit":"kg"}]
        # No pricing assumptions or invented facts.
        example["prices"]=[]
        example["cost_inputs"]={}
        (t/"input.json").write_text(json.dumps(example,ensure_ascii=False),encoding='utf-8')
        cmds=[
            ["node",str(ROOT/"scripts/suhail_tender_compile.mjs"),
             "--input",str(t/"input.json"),"--output",str(t/"stage1.json")],
            [sys.executable,str(ROOT/"bot/laptop/factory/tender_evidence_extract.py"),
             "--document",f"DOC-01={t/'document.xlsx'}","--output",str(t/"evidence.json")],
        ]
        for cmd in cmds:
            r=subprocess.run(cmd,cwd=ROOT,capture_output=True,text=True,timeout=20)
            self.assertEqual(r.returncode,0,r.stderr)
        template(t/"t.docx")
        cmd=[sys.executable,str(SCRIPT),"--input",str(t/"input.json"),
             "--stage1",str(t/"stage1.json"),"--evidence",str(t/"evidence.json"),
             "--template",str(t/"t.docx"),"--form-type","works_boq",
             "--output",str(t/"draft.docx"),"--audit",str(t/"audit.json")]
        r=subprocess.run(cmd,cwd=ROOT,capture_output=True,text=True,timeout=25)
        self.assertEqual(r.returncode,0,r.stderr)
        self.assertEqual(Document(t/"draft.docx").tables[0].cell(1,2).text,"مادة تجريبية 1")
        self.assertEqual(json.loads((t/"audit.json").read_text())["rows_filled"],1)
        self.assertEqual(subprocess.run(cmd,cwd=ROOT,capture_output=True,timeout=25).returncode,1)
        wb=Workbook(); ws=wb.active
        ws.append(["رقم البند","الوصف","الكمية","الوحدة"])
        ws.append(["BOQ-1","مادة تجريبية 1",3,"kg"])
        wb.save(t/"document.xlsx")
        cmd[cmd.index("--output")+1]=str(t/"draft2.docx")
        cmd[cmd.index("--audit")+1]=str(t/"audit2.json")
        r=subprocess.run(cmd,cwd=ROOT,capture_output=True,text=True,timeout=25)
        self.assertNotEqual(r.returncode,0)
        self.assertFalse((t/"draft2.docx").exists())

if __name__=="__main__":
    unittest.main(verbosity=2)
