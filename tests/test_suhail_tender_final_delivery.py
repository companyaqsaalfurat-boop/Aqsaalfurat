#!/usr/bin/env python3
"""No-network, no-production SUHAIL package/router acceptance tests."""
import importlib.util
import json
from pathlib import Path
import os
import sys
import tempfile
import unittest

from docx import Document
from openpyxl import Workbook

ROOT=Path(__file__).resolve().parents[1]
def module(filename,name):
    spec=importlib.util.spec_from_file_location(name,ROOT/"scripts"/filename)
    mod=importlib.util.module_from_spec(spec);spec.loader.exec_module(mod);return mod
pipeline=module("suhail_tender_offline_pipeline.py","pipeline")
bridge=module("suhail_tender_prepare_factory.py","factory_bridge")
router=module("suhail_tender_ai_router.py","ai_router")
full=module("suhail_tender_full_draft.py","full_draft")

class FullPackageTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory(prefix="suhail-e2e-")
        self.addCleanup(self.tmp.cleanup)
        self.d=Path(self.tmp.name)
        self.payload=json.loads((ROOT/"examples/suhail_tender_compiler_DEMO_ONLY.json").read_text(encoding="utf-8"))
        self.payload["source_files"]=[{"ref":"E01","path":"source.xlsx"}]
        (self.d/"input.json").write_text(json.dumps(self.payload,ensure_ascii=False),encoding="utf-8")
        wb=Workbook(); ws=wb.active;ws.append(["رقم البند","المادة","الكمية","الوحدة"])
        for row in self.payload["tender"]["boq"]:
            ws.append([row["id"],row["spec"],float(row["quantity"]),row["unit"]])
        wb.save(self.d/"source.xlsx")
        doc=Document()
        tbl=doc.add_table(rows=4,cols=9)
        labels=["رقم الفقرة","رقم الفقرة","وصف الفقرة","الوحدة","الكمية",
                "السعر رقما","السعر كتابة","مبلغ الفقرة رقما","مبلغ الفقرة كتابة"]
        for i,val in enumerate(labels): tbl.cell(0,i).text=val
        tbl.cell(3,0).text="المجموع"
        doc.save(self.d/"template.docx")
        self.schedule={"schema_version":1,"kind":"suhail_proposed_bid_prices",
                  "tender_id":"T-123","company_id":"DEMO_CO_A","currency":"IQD",
                  "items":[{"boq_id":r["id"],"unit_price_iqd":"1000",
                            "basis":"operator_supplied_for_review","bid_price_status":"unapproved",
                            "supplier_cost_is_bid_price":False}
                           for r in self.payload["tender"]["boq"]]}
        (self.d/"prices.json").write_text(json.dumps(self.schedule),encoding="utf-8")
        self.mapping={"tender_id":"T-123","company_id":"DEMO_CO_A",
                      "invitation_number":"TEST-123", "company_key":"تجربة فقط",
                      "entity_recipe":"تجربة فقط","reviewed_by_owner":True}
    def compile(self,hasprices=True):
        return pipeline.perform(self.d/"input.json",self.d/"template.docx","works_boq",
                    self.d/"compiled",self.d/"prices.json" if hasprices else None)
    def test_job_draft_contains_exact_explicit_prices_and_no_authority(self):
        self.compile()
        status=bridge.execute(self.d/"compiled",self.mapping,self.d/"handoff")
        self.assertFalse(status["factory_rendered"])
        self.assertFalse(status["may_print"])
        job=bridge.read(self.d/"handoff"/"FACTORY_JOB_REVIEW_ONLY.json")
        self.assertEqual(job["items"][0]["price"],"1000.00")
        self.assertEqual(job["items"][1]["price"],"1000.00")
        self.assertEqual(job["part4"],"PART4_REVIEW_DRAFT.docx")
        self.assertFalse((self.d/"handoff"/"COMPLETE_PACKAGE_DRAFT_REVIEW_ONLY").exists())
    def test_no_proposed_price_is_fail_closed(self):
        self.compile(hasprices=False)
        with self.assertRaisesRegex(bridge.Unsafe,"identity_or_price_mismatch"):
            bridge.execute(self.d/"compiled",self.mapping,self.d/"x")
    def test_company_recipe_explicit_mapping(self):
        self.compile()
        self.mapping["reviewed_by_owner"]=False
        with self.assertRaisesRegex(bridge.Unsafe,"requires_manual"):
            bridge.execute(self.d/"compiled",self.mapping,self.d/"x")
    def test_replaced_part4_refused(self):
        self.compile()
        p=self.d/"compiled"/"PART4_PRICE_PROPOSAL_DRAFT.docx"
        with p.open("ab") as f:f.write(b"tamper")
        with self.assertRaisesRegex(bridge.Unsafe,"untrusted_part4"):
            bridge.execute(self.d/"compiled",self.mapping,self.d/"x")
    def test_isolated_draft_factory_output_and_no_official_number(self):
        self.compile()
        snap=self.d/"snapshot";snap.mkdir();(snap/"الجهات").mkdir()
        (snap/"الشركات.json").write_text(json.dumps({"تجربة فقط":{
            "الاسم_القانوني":"شركة اختبار فقط",
            "المدير":"مدير تجريبي",
            "نموذج_الكتاب":"letterhead.docx",
            "الرقم_التالي":999
        }},ensure_ascii=False),encoding="utf-8")
        (snap/"الجهات"/"تجربة فقط.json").write_text(
            json.dumps({"النوع":"أعمال","المستمسكات":["فحص تجريبي فقط"],
                        "الترتيب":["عرض فني","القسم الرابع","تعهدات","عرض تجاري"],
                        "المدة":"30","الضمان":"90","مكان_التسليم":"موقع اختبار",
                        "المتطلبات":[]},ensure_ascii=False),encoding="utf-8")
        letter=Document()
        for value in ("العدد: 000", "التاريخ: 2026", "الى / جهة اختبار", "م/ دعوة", 
                      "نحن شركة اختبار فقط نقدم هذا المستند لغرض الاختبار الذي لا يخص شركة حقيقية.",
                      "المدير المفوض"):
            letter.add_paragraph(value)
        letter.save(snap/"letterhead.docx")
        result=bridge.execute(self.d/"compiled",self.mapping,self.d/"full",snap)
        self.assertTrue(result["factory_rendered"])
        self.assertFalse(result["may_issue_number"])
        self.assertTrue((self.d/"full"/"COMPLETE_PACKAGE_DRAFT_REVIEW_ONLY").is_dir())
        self.assertFalse((snap/"مسودات").exists())
        for forbidden in ["طلبات","سجل الصادر.xlsx","سجل المناقصات.xlsx"]:
            self.assertFalse((snap/forbidden).exists())
    def test_snapshot_symlink_rejected(self):
        self.compile()
        s=self.d/"snapshot";s.mkdir()
        try:
            (s/"link").symlink_to(self.d/"input.json")
        except OSError as exc:
            if getattr(exc, 'winerror', None) == 1314:
                self.skipTest('Windows symlink privilege unavailable')
            raise
        with self.assertRaisesRegex(bridge.Unsafe,"snapshot_symlink"):
            bridge.execute(self.d/"compiled",self.mapping,self.d/"x",s)

    def test_one_command_builds_compiler_draft_without_ai_or_network(self):
        from types import SimpleNamespace
        a=SimpleNamespace(input=str(self.d/"input.json"),template=str(self.d/"template.docx"),
             form_type="works_boq",pricing=None,mapping=None,factory_snapshot=None,
             config=None,triage=None,budget_ledger=None,execute_paid_review=False,
             output_dir=str(self.d/"one_command"))
        result=full.run(a)
        self.assertFalse(result["submitted"])
        self.assertEqual(result["ai_review"]["paid_model_calls"],0)
        self.assertTrue((self.d/"one_command"/"COMPILER_REVIEW"/"SUMMARY_REVIEW_ONLY.json").exists())
        self.assertTrue((self.d/"one_command"/"FINAL_RUN_REPORT.json").exists())
        self.assertFalse((self.d/"one_command"/"FACTORY_DRAFT_REVIEW").exists())

    def test_one_command_rejects_watched_queues(self):
        from types import SimpleNamespace
        q=self.d/"طلبات";q.mkdir()
        a=SimpleNamespace(input=str(self.d/"input.json"),template=str(self.d/"template.docx"),
             form_type="works_boq",pricing=None,mapping=None,factory_snapshot=None,
             config=None,triage=None,budget_ledger=None,execute_paid_review=False,
             output_dir=str(q/"output"))
        with self.assertRaisesRegex(full.Refused,"watched_or_official_queue"):
            full.run(a)

class SmartRouteTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.d=Path(self.tmp.name)
        self.config={"providers":{
           "openai_economy":{"model":"test-economy-model","usd_per_million_input":1,"usd_per_million_output":2},
           "anthropic_opus":{"model":"test-opus-model","usd_per_million_input":4,"usd_per_million_output":20}
          }, "opus_issue_codes":["complex_legal_clause","critical_contradiction"],
           "max_output_tokens":300,
           "monthly_budget_micro_usd":500000,"tender_budget_micro_usd":250000}
        self.triage={"kind":"suhail_human_reviewed_ai_triage","reviewed_for_external_ai":True,
                     "tender_id":"T123","company_id":"CO1","issue_code":"simple_clarification",
                     "evidence_excerpts":[{"source_ref":"DOC1:p2","text":"فقرة فنية في وثيقة تجربة فقط لغرض الفحص."}]}
    def test_local_dry_plan_zero_calls(self):
        plan=router.route(self.config,self.triage)
        self.assertEqual(plan["provider"],"openai_economy")
        self.assertFalse(plan["authorized_execution"])
        self.assertFalse((self.d/"cost.sqlite").exists())
    def test_opus_only_complex(self):
        self.triage["issue_code"]="complex_legal_clause"
        self.assertEqual(router.route(self.config,self.triage)["provider"],"anthropic_opus")
    def test_no_spend_without_explicit_switch(self):
        with self.assertRaisesRegex(router.Refused,"paid_model_gate_disabled"):
            router.route(self.config,self.triage,self.d/"ledger.sqlite",True,
                         client=lambda *a: (_ for _ in ()).throw(AssertionError("never should call")))
    def test_suspicious_secret_excerpt_blocked(self):
        self.triage["evidence_excerpts"][0]["text"]="authorization: Bearer sample-key"
        with self.assertRaisesRegex(router.Refused,"sensitive_or_oversize_excerpt"):
            router.route(self.config,self.triage)
    def test_paid_mock_records_actual_usage_and_deduplicates(self):
        old=os.environ.get("SUHAIL_ALLOW_PAID_REVIEW")
        os.environ["SUHAIL_ALLOW_PAID_REVIEW"]="YES"
        try:
            counter=[]
            def model(*args):
                counter.append(1)
                return {"findings":[{"issue":"ملاحظة تحتاج مراجعة","source_ref":"DOC1:p2",
                        "uncertainty":"الدليل محدود"}],"missing_information":[]},280,110
            result=router.route(self.config,self.triage,self.d/"ledger.sqlite",True,client=model)
            self.assertEqual(result["usage"]["input_tokens"],280)
            self.assertFalse(result["approved"])
            self.assertEqual(len(counter),1)
            with self.assertRaisesRegex(router.Refused,"request_already_used"):
                router.route(self.config,self.triage,self.d/"ledger.sqlite",True,client=model)
            self.assertEqual(len(counter),1)
        finally:
            if old is None: os.environ.pop("SUHAIL_ALLOW_PAID_REVIEW",None)
            else: os.environ["SUHAIL_ALLOW_PAID_REVIEW"]=old
    def test_bad_source_claim_rejected_even_if_model_returns(self):
        with self.assertRaisesRegex(router.Refused,"unsupported_source_claim"):
            router.parse_review({"findings":[{"issue":"fake","source_ref":"MISSING",
               "uncertainty":"none"}],"missing_information":[]},{"DOC1:p2"})
    def test_monthly_budget_blocks_before_network(self):
        os.environ["SUHAIL_ALLOW_PAID_REVIEW"]="YES"
        try:
            self.config["monthly_budget_micro_usd"]=1
            self.config["tender_budget_micro_usd"]=1
            with self.assertRaisesRegex(router.Refused,"paid_budget_invalid|api_budget_exceeded"):
                router.route(self.config,self.triage,self.d/"ledger.sqlite",True,
                      client=lambda *_: (_ for _ in ()).throw(AssertionError("network")))
        finally:
            os.environ.pop("SUHAIL_ALLOW_PAID_REVIEW",None)
    def test_timeout_does_not_auto_retry(self):
        os.environ["SUHAIL_ALLOW_PAID_REVIEW"]="YES"
        try:
            def timeout(*_):
                raise TimeoutError("unknown billing status")
            with self.assertRaises(TimeoutError):
                router.route(self.config,self.triage,self.d/"ledger.sqlite",True,client=timeout)
            with self.assertRaisesRegex(router.Refused,"request_already_used"):
                router.route(self.config,self.triage,self.d/"ledger.sqlite",True,client=timeout)
        finally:
            os.environ.pop("SUHAIL_ALLOW_PAID_REVIEW",None)

if __name__=="__main__":unittest.main()
