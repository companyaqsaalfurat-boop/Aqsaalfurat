#!/usr/bin/env python3
"""Stage 4 and orchestrator tests: synthetic fixtures, no paid APIs, printing or production."""
import importlib.util
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

from docx import Document
from openpyxl import Workbook

ROOT=Path(__file__).resolve().parents[1]
FACTORY=ROOT/"bot/laptop/factory"
sys.path.insert(0,str(FACTORY))
import tender_proposal_complete as proposal
import tender_part4_fill as stage3
import tender_evidence_extract as extract
spec=importlib.util.spec_from_file_location("suhail_pipeline",ROOT/"scripts/suhail_tender_offline_pipeline.py")
pipeline=importlib.util.module_from_spec(spec)
spec.loader.exec_module(pipeline)

class CompilerLargeStageTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory(prefix="suhail-compiler-full-")
        self.addCleanup(self.tmp.cleanup)
        self.d=Path(self.tmp.name)
        self.payload=json.loads((ROOT/"examples/suhail_tender_compiler_DEMO_ONLY.json").read_text(encoding="utf-8"))
        self.payload["source_files"]=[{"ref":"DOC-01","path":"source.xlsx"}]
        self.input=self.d/"input.json"
        self.doc=self.d/"source.xlsx"
        self.template=self.d/"template.docx"
        self.prices=self.d/"prices.json"
        self.create_source()
        self.create_template()
        self.write_input()
        self.price_schedule()
    def write_input(self):
        self.input.write_text(json.dumps(self.payload,ensure_ascii=False),encoding="utf-8")
    def create_source(self,alter_qty=False):
        wb=Workbook()
        ws=wb.active
        ws.title="مواد"
        ws.append(["رقم البند","المادة","الكمية","الوحدة"])
        for idx,row in enumerate(self.payload["tender"]["boq"]):
            q=float(row["quantity"])
            ws.append([row["id"],row["spec"],q+1 if alter_qty and idx==0 else q,row["unit"]])
        wb.save(self.doc)
    def create_template(self):
        d=Document()
        table=d.add_table(rows=4,cols=9)
        headers=["رقم الفقرة","رقم الفقرة","وصف الفقرة","الوحدة","الكمية",
                 "السعر رقما","السعر كتابة","مبلغ الفقرة رقما","مبلغ الفقرة كتابة"]
        for col,name in enumerate(headers):
            table.cell(0,col).text=name
        table.cell(3,0).text="المجموع"
        d.save(self.template)
    def price_schedule(self):
        data={"schema_version":1,"kind":"suhail_proposed_bid_prices",
              "tender_id":self.payload["tender"]["id"],
              "company_id":self.payload["company"]["id"],"currency":"IQD",
              "items":[{"boq_id":"BOQ-1","unit_price_iqd":"33000.25",
                        "basis":"operator_supplied_for_review",
                        "bid_price_status":"unapproved",
                        "supplier_cost_is_bid_price":False}]}
        self.prices.write_text(json.dumps(data),encoding="utf-8")
    def invoke(self,prices=True, target="final"):
        return pipeline.perform(self.input,self.template,"works_boq",self.d/target,
                                self.prices if prices else None)

    def test_end_to_end_prices_correct_and_no_official_actions(self):
        s=self.invoke()
        self.assertEqual(s["result"],"word_draft_created_requires_human_review")
        out=self.d/"final"
        self.assertEqual(len(list(out.iterdir())),11)
        clauses=proposal.load_json(out/"TENDER_REQUIREMENTS_REVIEW_ONLY.json")
        independent=proposal.load_json(out/"TENDER_INDEPENDENT_AUDIT_REVIEW_ONLY.json")
        self.assertEqual(clauses["kind"],"suhail_tender_requirements_review_only")
        self.assertEqual(independent["kind"],"suhail_independent_tender_review_only")
        self.assertFalse(clauses["may_submit"])
        self.assertFalse(independent["may_print"])
        self.assertEqual(independent["status"],"human_review_required")
        self.assertTrue(s["requirements_review"]["human_entry_decision_required"])
        audit=proposal.load_json(out/"PART4_PRICE_PROPOSAL_AUDIT.json")
        self.assertEqual(audit["rows"][0]["proposed_line_total_iqd"],"412503.13")
        self.assertIsNone(audit["total_proposal_value_iqd_if_complete"])
        self.assertEqual(audit["missing_proposed_prices"],["BOQ-2"])
        self.assertFalse(audit["approved"])
        self.assertFalse(audit["printed"])
        self.assertEqual(audit["paid_model_tokens"],0)
        built=Document(out/"PART4_PRICE_PROPOSAL_DRAFT.docx")
        self.assertEqual(built.tables[0].cell(1,5).text,"33000.25")
        self.assertEqual(built.tables[0].cell(1,7).text,"412503.13")
        self.assertEqual(built.tables[0].cell(1,4).text,"12.5")
        self.assertEqual(built.tables[0].cell(2,5).text,"")
        self.assertEqual(built.tables[0].cell(3,0).text,"المجموع")
        factory=proposal.load_json(out/"FACTORY_HANDOFF_REVIEW_ONLY.json")
        self.assertIsNone(factory["factory_command"])
        self.assertFalse(factory["may_submit_to_factory"])
        router=proposal.load_json(out/"API_ROUTER_BOUNDARY_DISABLED.json")
        self.assertFalse(router["enabled"])
        self.assertEqual(router["request_calls"],[])
        self.assertEqual(router["paid_model_tokens"],0)

    def test_goods_supply_price_cells_and_total_boundary(self):
        goods=Document()
        table=goods.add_table(rows=6,cols=7)
        header=["بلد المنشأ","السعر الإجمالي لكل بند","وحدة السعرDDP",
                "الكميات والوحدات ","تاريخ التسليم","وصف السلع","رقم البند"]
        for i,label in enumerate(header):
            table.cell(2,i).text=label
        table.cell(3,2).text="[أدخل وحدة السعر]"
        table.cell(5,1).text="السعر الإجمالي: السلع"
        goods.save(self.template)
        pipeline.perform(self.input,self.template,"goods_supply",
                         self.d/"goods_result",self.prices)
        written=Document(self.d/"goods_result"/"PART4_PRICE_PROPOSAL_DRAFT.docx")
        t=written.tables[0]
        self.assertEqual(t.cell(3,6).text,"BOQ-1")
        self.assertEqual(t.cell(3,2).text,"33000.25")
        self.assertEqual(t.cell(3,1).text,"412503.13")
        self.assertEqual(t.cell(5,1).text,"السعر الإجمالي: السلع")

    def test_no_prices_still_creates_safe_blank_draft(self):
        self.invoke(prices=False)
        audit=proposal.load_json(self.d/"final"/"PART4_PRICE_PROPOSAL_AUDIT.json")
        self.assertEqual(len(audit["missing_proposed_prices"]),2)
        self.assertEqual(audit["sum_of_supplied_proposals_iqd_not_bid_total"],"0.00")

    def test_wrong_company_invalid_price_and_duplicate_refused(self):
        self.invoke(prices=False)
        review=proposal.load_json(self.d/"final"/"STAGE2_RECONCILED.json")
        p=proposal.load_json(self.prices)
        p["company_id"]="OTHER"
        with self.assertRaisesRegex(proposal.Refused,"wrong_tender"):
            proposal.verify_price_schedule(review,p)
        p["company_id"]=review["company_id"]
        p["items"][0]["unit_price_iqd"]="-1"
        with self.assertRaisesRegex(proposal.Refused,"invalid_price"):
            proposal.verify_price_schedule(review,p)
        p["items"][0]["unit_price_iqd"]="100"
        p["items"].append(dict(p["items"][0]))
        with self.assertRaisesRegex(proposal.Refused,"duplicate_price"):
            proposal.verify_price_schedule(review,p)

    def test_changed_document_prevents_draft_and_rejects_overwrite(self):
        self.invoke()
        with self.assertRaisesRegex(pipeline.Refused,"output_directory_must_not_exist"):
            self.invoke()
        self.create_source(alter_qty=True)
        changed=pipeline.perform(self.input,self.template,"works_boq",self.d/"after_change",None)
        self.assertEqual(changed["result"],"needs_source_review_no_word_created")
        self.assertFalse((self.d/"after_change"/"PART4_PRICE_PROPOSAL_DRAFT.docx").exists())

    def test_escape_paths_and_missing_evidence_rejected(self):
        self.payload["source_files"][0]["path"]="../outside.xlsx"
        self.write_input()
        with self.assertRaisesRegex(pipeline.Refused,"invalid_relative_document_path"):
            self.invoke(prices=False)
        self.payload["source_files"][0]["path"]="source.xlsx"
        self.write_input()
        self.create_source(alter_qty=True)
        result=self.invoke(prices=False)
        self.assertIn("needs_source_review",result["result"])
        self.assertGreater(len(result["issues"]),0)

    def test_pdf_no_rows_yields_review_no_fabricated_word(self):
        self.payload["source_files"][0]["path"]="source.pdf"
        self.write_input()
        import fitz
        pdf=fitz.open()
        pdf.new_page()
        pdf.save(self.d/"source.pdf")
        pdf.close()
        result=self.invoke(prices=False)
        self.assertEqual(result["result"],"needs_source_review_no_word_created")
        self.assertFalse((self.d/"final"/"PART4_PRICE_PROPOSAL_DRAFT.docx").exists())

    def test_quote_never_promoted_to_bid_price_without_explicit_schedule(self):
        self.invoke(prices=False)
        r=proposal.load_json(self.d/"final"/"STAGE2_RECONCILED.json")
        self.assertIsNotNone(r["part_four"]["rows"][0].get("unit_price_iqd"))
        audit=proposal.load_json(self.d/"final"/"PART4_PRICE_PROPOSAL_AUDIT.json")
        self.assertEqual(audit["proposed_priced_rows"],0)

    def test_boundaries_no_remote_calls_or_sensitive_prompt_echo(self):
        self.invoke(prices=False)
        boundary=proposal.load_json(self.d/"final"/"API_ROUTER_BOUNDARY_DISABLED.json")
        self.assertFalse(boundary["enabled"])
        self.assertEqual(boundary["request_calls"],[])
        self.assertIn("print",boundary["prohibited_actions"])
        self.assertEqual(boundary["paid_model_calls"],0)

if __name__=="__main__":
    unittest.main()
