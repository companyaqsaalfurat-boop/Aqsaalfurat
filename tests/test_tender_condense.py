"""Card H synthetic tests: never use real tenders or company records."""
import hashlib
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

FACTORY = Path(__file__).resolve().parents[1] / "bot/laptop/factory"
sys.path.insert(0, str(FACTORY))
import condense
import tender_engine
from factory_agent import Factory, Refused
from doc_edit_local import Refused as LocalRefused

STANDARD = "على جميع مقدمي العطاءات اتباع هذه التعليمات العامة الواردة في دليل الشروط العامة والالتزام بنموذج التعليمات."
VARIABLE = "الكلفة التخمينية: 75000000 دينار\nموعد الغلق: 2026/11/22\nالتأمينات الأولية: 1500000 دينار"
KEYS = "مدة التنفيذ: 75 يوم\nالغرامات: 0.1% عن كل يوم\nشروط الدفع: الدفعات عند استلام الأعمال"

class CardHTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.folder = Path(self.tmp.name)
        self.boiler = self.folder / "library"
        self.patcher = patch.object(condense, "BOILERPLATE_DIR", self.boiler)
        self.patcher.start()
        self.addCleanup(self.patcher.stop)

    def fixture(self, name="a.txt", text=None):
        p = self.folder / name
        p.write_text(text if text is not None else f"{STANDARD}\n\n{VARIABLE}\n\n{KEYS}", encoding="utf-8")
        return p

    def test_known_generic_clause_is_removed_but_numeric_changes_are_preserved(self):
        self.boiler.mkdir()
        (self.boiler/"contracting.txt").write_text(STANDARD, encoding="utf-8")
        file = self.fixture()
        text, report = condense.condense(file, kind="contracting")
        self.assertNotIn(STANDARD, text)
        self.assertIn("75000000", text)
        self.assertIn("2026/11/22", text)
        self.assertIn("75 يوم", text)
        self.assertEqual(report["fields"]["estimated_cost"]["page"], 1)
        self.assertEqual(report["fields"]["closing"]["status"], "found")
        self.assertEqual(report["stats"]["removed_boilerplate"], 1)
        self.assertFalse(report["missing_ocr_pages"])

    def test_no_numeric_clause_is_removed_even_if_exact_boilerplate(self):
        numeric = "يتم تقديم التأمينات الأولية بمبلغ 1000000 دينار لضمان حقوق المشتري أثناء إجراءات المناقصة."
        self.boiler.mkdir()
        (self.boiler/"general.txt").write_text(numeric, encoding="utf-8")
        file = self.fixture(text=numeric)
        text, report = condense.condense(file)
        self.assertIn(numeric, text)
        self.assertEqual(report["stats"]["removed_boilerplate"], 0)

    def test_learn_requires_distinct_sources_and_records_only_sha256_not_paths(self):
        a = self.fixture("case1.txt", STANDARD+"\n\nملف A")
        b = self.fixture("case2.txt", STANDARD+"\n\nملف B")
        first = condense.learn([a], "contracting")
        self.assertEqual(first["added"], 0)
        second = condense.learn([a,b], "contracting")
        self.assertEqual(second["added"], 1)
        data = (self.boiler/"contracting.sources.json").read_text(encoding="utf-8")
        self.assertNotIn("case1.txt", data)
        self.assertNotIn(str(self.folder), data)
        self.assertEqual(len(json.loads(data)[0]["sources_sha256"]), 2)
        self.assertEqual(condense.learn([a,b], "contracting")["added"], 0)

    def test_normalized_arabic_field_and_missing_numeric_value(self):
        file = self.fixture(text="التأمينات الأوّلية\n\nللمشتري وحده قبول الوثائق أو رفضها.")
        text, report = condense.condense(file)
        self.assertEqual(report["fields"]["bid_security"]["status"], "missing")
        self.assertTrue(report["fields"]["bid_security"]["evidence"])
        self.assertEqual(report["fields"]["performance"]["value"], "missing")

    def test_factory_writes_new_summary_and_json_only_inside_allowed_root(self):
        file = self.fixture()
        target = self.folder/"summary.md"
        factory = Factory([str(self.folder)])
        out = factory.run("tender_condense", {"path":str(file), "out":str(target), "kind":"general"})
        self.assertTrue(out["complete"])
        self.assertEqual(out["source"]["sha256"], hashlib.sha256(file.read_bytes()).hexdigest())
        self.assertTrue(target.exists())
        self.assertTrue(target.with_suffix(".json").exists())
        with self.assertRaises(Refused):
            factory.run("tender_condense", {"path":str(file), "out":str(target)})
        with self.assertRaises((Refused,LocalRefused)):
            factory.run("tender_condense", {"path":str(file), "out":"/tmp/forbidden-card-h.md"})

    def test_factory_defaults_to_new_local_file_without_overwriting(self):
        self.fixture()
        data_folder = self.folder / "factorydata"
        data_folder.mkdir()
        factory = Factory([str(self.folder)], data_dir=str(data_folder))
        source = self.folder / "a.txt"
        result = factory.run("tender_condense", {"path":str(source), "kind":"general"})
        saved = Path(result["summary"])
        self.assertTrue(saved.exists())
        self.assertEqual(saved.parent.name, "ملخصات المناقصات")
        self.assertIsNotNone(result["condensed"])
        self.assertTrue(result["complete"])
        self.assertNotEqual(result["source"]["sha256"], "0"*64)

    def test_synthetic_repetition_can_reduce_size_without_dropping_numeric_terms(self):
        self.boiler.mkdir()
        (self.boiler/"general.txt").write_text(STANDARD, encoding="utf-8")
        source=self.fixture(text=("\n\n".join([STANDARD]*100)+"\n\n"+VARIABLE+"\n\n"+KEYS))
        result, report=condense.condense(source)
        self.assertGreaterEqual(report["stats"]["saved_pct_approx"],80)
        for exact in ("75000000","2026/11/22","75 يوم","0.1%"):
            self.assertIn(exact,result)
        self.assertIn(f"التوفير التقريبي: {report['stats']['saved_pct_approx']:.1f}%",result)

    def test_scanned_page_does_not_claim_complete(self):
        try:
            import fitz
        except ImportError:
            self.skipTest("PyMuPDF unavailable")
        source=self.folder/"two-pages.pdf"
        with fitz.open() as pdf:
            a=pdf.new_page()
            a.insert_text((50,50),"Synthetic selectable page: document only, no corporate information."*2)
            pdf.new_page()  # A blank / scanned page needs OCR review.
            pdf.save(str(source))
        _,report=condense.condense(source)
        self.assertFalse(report["complete"])
        self.assertEqual(report["missing_ocr_pages"],[2])
        self.assertEqual(report["pages"],2)

    def test_engine_unknown_form_can_attach_summary_but_never_authorize_build(self):
        file = self.fixture()
        fake = {"schema_version":1, "source":{"name":"x.pdf","sha256":"a"*64},
                "complete":False,"pages":2,"missing_ocr_pages":[2],
                "fields":{},"stats":{"saved_pct_approx":50}}
        # Study uses real PDF source fingerprint, but this test overrides the legacy extractor.
        file.write_bytes(b"%PDF-1.4\nsynthetic only")
        fake["source"]["sha256"] = hashlib.sha256(file.read_bytes()).hexdigest()
        with patch.object(tender_engine.lmd,"read_text",return_value="غير معروف"):
            with patch.object(condense,"condense",return_value=("نص تجريبي",fake)):
                out=tender_engine.study(file,use_condensed=True)
        self.assertEqual(out["status"],"unsupported_or_unreadable")
        self.assertEqual(out["next_step"],"ocr_required_before_document_lane")
        self.assertFalse(out["authorized_to_build"])
        self.assertIn(2,out["condensed"]["missing_ocr_pages"])

if __name__=="__main__":
    unittest.main()
