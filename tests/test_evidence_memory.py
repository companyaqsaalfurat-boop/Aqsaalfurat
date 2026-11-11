"""بطاقة EVIDENCE-MEMORY (جهة اللابتوب): condense.py يطلع فهرس صفحات وحقائق بالقواعد بصفحتها ونصها الحرفي.
Synthetic documents only; no real tender or company record."""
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
from factory_agent import Factory

PAGE = ("الكلفة التخمينية: 75000000 دينار\n\nموعد الغلق: 2026/11/22\n\n"
        "مدة التنفيذ: 75 يوم\n\nالغرامات: 0.1% عن كل يوم\n\nشروط الدفع: الدفعات عند استلام الأعمال")
KEYS_ALLOWED = set(condense.FIELDS)


class EvidenceMemoryTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.folder = Path(self.tmp.name)
        p = patch.object(condense, "BOILERPLATE_DIR", self.folder / "library")
        p.start()
        self.addCleanup(p.stop)

    def fixture(self, name="a.txt", text=PAGE):
        f = self.folder / name
        f.write_text(text, encoding="utf-8")
        return f

    def test_evidence_binds_every_fact_to_source_page_and_verbatim_quote(self):
        f = self.fixture()
        _, report = condense.condense(f)
        ev = report["evidence"]
        self.assertEqual(ev["schema"], 1)
        self.assertEqual(ev["source_sha256"], hashlib.sha256(f.read_bytes()).hexdigest())
        self.assertEqual(ev["source_sha256"], report["source"]["sha256"])
        self.assertEqual([p["page"] for p in ev["pages"]], [1])
        page = ev["pages"][0]
        self.assertEqual(page["text_sha256"], hashlib.sha256(PAGE.encode("utf-8")).hexdigest())
        self.assertEqual(page["chars"], len(PAGE))
        self.assertEqual((page["ocr"], page["readable"]), (False, True))
        self.assertNotIn("text", page)  # page text never leaves the laptop through the index
        keys = {fact["key"] for fact in ev["facts"]}
        self.assertTrue({"estimated_cost", "closing", "execution_duration", "penalties", "payment"} <= keys)
        flat = " ".join(PAGE.split())
        for fact in ev["facts"]:
            self.assertEqual(fact["origin"], "rules")
            self.assertIn(fact["key"], KEYS_ALLOWED)
            self.assertEqual(fact["page"], 1)
            for part in fact["quote"].split(" | "):
                self.assertIn(part, flat)
        payment = [x for x in ev["facts"] if x["key"] == "payment"]
        self.assertEqual(payment[0]["quote"], "شروط الدفع: الدفعات عند استلام الأعمال")

    def test_one_changed_byte_gives_a_new_source_hash(self):
        a = condense.condense(self.fixture("a.txt"))[1]["evidence"]
        b = condense.condense(self.fixture("b.txt", PAGE.replace("75 يوم", "76 يوم")))[1]["evidence"]
        self.assertNotEqual(a["source_sha256"], b["source_sha256"])
        self.assertNotEqual(a["pages"][0]["text_sha256"], b["pages"][0]["text_sha256"])
        dur = lambda ev: [x["quote"] for x in ev["facts"] if x["key"] == "execution_duration"]
        self.assertNotEqual(dur(a), dur(b))

    def test_a_label_without_a_number_is_not_a_numeric_fact(self):
        ev = condense.condense(self.fixture(text="الكلفة التخمينية تحدد لاحقاً حسب الكشف"))[1]["evidence"]
        self.assertEqual([x for x in ev["facts"] if x["key"] == "estimated_cost"], [])

    def test_quote_that_is_not_on_its_page_is_dropped(self):
        fields = {"payment": {"evidence": [{"value": "شروط الدفع: نص غير موجود", "page": 1},
                                           {"value": "شروط الدفع: نقداً", "page": 2}]}}
        ev = condense.evidence("a" * 64, [(1, "نص آخر"), (2, "شروط الدفع: نقداً")], [], [], fields)
        self.assertEqual([(x["page"], x["quote"]) for x in ev["facts"]], [(2, "شروط الدفع: نقداً")])

    def test_ocr_and_unreadable_pages_are_flagged_in_the_index(self):
        import fitz
        pdf = self.folder / "scan.pdf"
        doc = fitz.open()
        doc.new_page().insert_text((72, 72), "Page one has enough plain text to be readable without OCR at all.")
        doc.new_page()
        doc.new_page()
        doc.save(str(pdf))
        doc.close()
        ocr_dir = self.folder / "ocr"
        ocr_dir.mkdir()
        (ocr_dir / "page-0002.txt").write_text("شروط الدفع: الدفعات عند استلام الأعمال كاملة بعد الفحص والمطابقة", encoding="utf-8")
        _, report = condense.condense(pdf, ocr="drive", ocr_dir=str(ocr_dir))
        pages = {p["page"]: p for p in report["evidence"]["pages"]}
        self.assertEqual((pages[1]["ocr"], pages[1]["readable"]), (False, True))
        self.assertEqual((pages[2]["ocr"], pages[2]["readable"]), (True, True))
        self.assertEqual((pages[3]["ocr"], pages[3]["readable"]), (False, False))
        self.assertEqual([x["page"] for x in report["evidence"]["facts"] if x["key"] == "payment"], [2])

    def test_factory_condense_result_carries_the_optional_evidence_block(self):
        source = self.fixture()
        factory = Factory([str(self.folder)])
        out = factory.run("tender_condense", {"path": str(source), "out": str(self.folder / "s.md")})
        self.assertEqual(out["evidence"]["source_sha256"], out["source"]["sha256"])
        self.assertTrue(out["evidence"]["facts"])
        saved = json.loads((self.folder / "s.json").read_text(encoding="utf-8"))
        self.assertEqual(saved["evidence"], out["evidence"])
        # The block stays far below the device result limit for a normal document.
        self.assertLess(len(json.dumps(out["evidence"], ensure_ascii=False)), 20000)


if __name__ == "__main__":
    unittest.main()
