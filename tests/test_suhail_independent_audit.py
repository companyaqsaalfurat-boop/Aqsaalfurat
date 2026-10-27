"""Independent adversarial regression: AI cost ledger and Word field commands."""
import importlib.util
import os
import sqlite3
from contextlib import closing
import sys
import tempfile
import unittest
from pathlib import Path

from docx import Document
from docx.oxml import OxmlElement
from docx.oxml.ns import qn

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/"bot/laptop/factory"))
import tender_part4_fill as fill

spec=importlib.util.spec_from_file_location("independent_router",ROOT/"scripts/suhail_tender_ai_router.py")
router=importlib.util.module_from_spec(spec)
spec.loader.exec_module(router)

class IndependentAudit(unittest.TestCase):
    def test_word_external_field_command_refused_but_page_allowed(self):
        with tempfile.TemporaryDirectory() as folder:
            for command,should_pass in [("PAGE",True),
                         ('INCLUDEPICTURE "file:///nonexistent/safe-test.png"',False),
                         ('DDEAUTO fake application',False)]:
                path=Path(folder)/("safe" if should_pass else str(len(command)))
                path=path.with_suffix(".docx")
                doc=Document()
                para=doc.add_paragraph("Testing a document field")
                fld=OxmlElement("w:fldSimple")
                fld.set(qn("w:instr"),command)
                para._p.append(fld)
                doc.save(path)
                if should_pass:
                    fill.check_docx(path)
                else:
                    with self.assertRaisesRegex(fill.Refused,"unsafe_docx_field_instruction"):
                        fill.check_docx(path)
    def test_merged_quantity_unit_row_cannot_silently_corrupt_boq(self):
        import importlib.util
        spec=importlib.util.spec_from_file_location(
            "original_test_fixtures",ROOT/"tests/test_tender_part4_stage3.py")
        fixtures=importlib.util.module_from_spec(spec)
        spec.loader.exec_module(fixtures)
        with tempfile.TemporaryDirectory() as folder:
            template=Path(folder)/"template.docx"
            fixtures.template(template,kind="works_boq",blanks=2)
            doc=Document(template)
            doc.tables[0].cell(1,3).merge(doc.tables[0].cell(1,4))
            doc.save(template)
            with self.assertRaisesRegex(fill.Refused,"unsafe_merged_boq_data_cell"):
                fill.make_draft(template,fixtures.review(),"works_boq",
                                Path(folder)/"result.docx")

    def test_model_invalid_response_still_records_billed_usage(self):
        cfg={"providers":{"openai_economy":{"model":"test-economy",
                 "usd_per_million_input":1,"usd_per_million_output":2}},
             "opus_issue_codes":[],"max_output_tokens":300,
             "monthly_budget_micro_usd":500000,"tender_budget_micro_usd":250000}
        task={"kind":"suhail_human_reviewed_ai_triage","reviewed_for_external_ai":True,
              "tender_id":"T123","company_id":"CO1","issue_code":"simple_clarification",
              "evidence_excerpts":[{"source_ref":"DOC1:p2","text":"فقرة فنية في وثيقة تجربة فقط لغرض الفحص."}]}
        with tempfile.TemporaryDirectory() as folder:
            db=Path(folder)/"ledger.sqlite"
            old=os.environ.get("SUHAIL_ALLOW_PAID_REVIEW")
            os.environ["SUHAIL_ALLOW_PAID_REVIEW"]="YES"
            try:
                with self.assertRaisesRegex(router.Refused,"unsupported_source_claim"):
                    router.route(cfg,task,db,True,client=lambda *args:(
                       {"findings":[{"issue":"bad","source_ref":"FAKE","uncertainty":"unknown"}],
                        "missing_information":[]},10000,1000))
            finally:
                if old is None: os.environ.pop("SUHAIL_ALLOW_PAID_REVIEW",None)
                else: os.environ["SUHAIL_ALLOW_PAID_REVIEW"]=old
            with closing(sqlite3.connect(db)) as con:
                state, actual = con.execute(
                    "SELECT state, actual_micro FROM request_costs").fetchone()
            self.assertEqual(state,"budget_overrun_suspended")
            self.assertEqual(actual,12000)

if __name__=="__main__":
    unittest.main()
