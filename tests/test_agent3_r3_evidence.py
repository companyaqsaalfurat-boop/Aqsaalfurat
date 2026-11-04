"""Agent 03 R3 contract tests with synthetic local documents only."""
from __future__ import annotations
import hashlib
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

FACTORY = Path(__file__).resolve().parents[1] / "bot" / "laptop" / "factory"
sys.path.insert(0, str(FACTORY))
import r3_tender_evidence as r3


class R3TenderEvidenceTests(unittest.TestCase):
    def setUp(self):
        self.work = tempfile.TemporaryDirectory()
        self.addCleanup(self.work.cleanup)
        self.folder = Path(self.work.name)

    def source(self, content, name="fixture.txt"):
        path = self.folder / name
        path.write_text(content, encoding="utf-8")
        return path

    def pdf(self, pages, name="fixture.pdf"):
        import fitz
        target = self.folder / name
        with fitz.open() as document:
            for text in pages:
                page = document.new_page()
                if text:
                    page.insert_text((50, 60), text, fontsize=11)
            document.save(target)
        return target

    def fields(self, data):
        return {f["key"]: f for f in data["fields"]}

    def test_arabic_rtl_source_and_evidence_no_fabrication(self):
        path = self.source("الجهة المستفيدة: هيئة اختبار افتراضية\n"
                           "موعد الغلق: ٢٠٢٦/١١/٢٢\n"
                           "الكلفة التخمينية: 75000000 دينار\n"
                           "مدة التنفيذ: 75 يوم\n"
                           "شروط الدفع: عند استلام العمل\n")
        data = r3.build(path, "SYN-001", "D1")
        fields = self.fields(data)
        self.assertEqual(data["schema_version"], "suhail.tender-evidence.v1")
        self.assertEqual(data["source"]["sha256"], hashlib.sha256(path.read_bytes()).hexdigest())
        self.assertEqual(fields["closing_date"]["value"], "٢٠٢٦/١١/٢٢")
        self.assertEqual(fields["entity"]["value"], "هيئة اختبار افتراضية")
        self.assertEqual(fields["closing_date"]["evidence"][0]["page"], None)
        self.assertIn("موعد الغلق", fields["closing_date"]["evidence"][0]["quote"])
        self.assertEqual(fields["estimated_cost"]["status"], "extracted")
        self.assertEqual(fields["bid_security"]["value"], None)
        self.assertEqual(fields["bid_security"]["status"], "missing")
        self.assertEqual(data["ai_calls"], 0)
        self.assertFalse(data["ocr_performed"])
        self.assertFalse(data["may_submit"])
        self.assertFalse(data["source_authenticity_verified"])

    def test_invalid_or_ambiguous_date_needs_review(self):
        path = self.source("موعد الغلق: 2026/13/42\nموعد الغلق: 2026/11/22\n")
        field = self.fields(r3.build(path, "SYN-001", "D1"))["closing_date"]
        self.assertEqual(field["status"], "needs_review")
        self.assertIsNone(field["value"])
        self.assertEqual(len(field["evidence"]), 2)

    def test_conflicting_values_do_not_pick_first(self):
        path = self.source("موعد الغلق: 2026/11/22\nموعد الغلق: 2026/11/24\n")
        data = r3.build(path, "SYN-001", "D1")
        self.assertEqual(self.fields(data)["closing_date"]["status"], "needs_review")
        self.assertIn("conflicting_values_for_closing_date", data["warnings"])

    def test_label_without_numeric_value_needs_review(self):
        path = self.source("التأمينات الأولية: تحدد لاحقاً\n")
        field = self.fields(r3.build(path, "SYN-001", "D1"))["bid_security"]
        self.assertIsNone(field["value"])
        self.assertEqual(field["status"], "needs_review")
        self.assertTrue(field["evidence"])

    def test_scanned_page_retains_good_page_evidence_with_coverage_warning(self):
        pdf = self.pdf(["closing date: 2026/11/22. Contracting entity: Synthetic Agency for Testing.",
                        None])
        data = r3.build(pdf, "SYN-002", "DOC-PDF")
        fields = self.fields(data)
        self.assertEqual(data["source"]["pages"], 2)
        self.assertEqual(data["pages_needing_ocr_or_manual_review"], [2])
        self.assertEqual(fields["closing_date"]["status"], "extracted")
        self.assertEqual(fields["closing_date"]["evidence"][0]["page"], 1)
        self.assertEqual(fields["payment_terms"]["status"], "needs_review")
        self.assertIn("incomplete_source_coverage", data["warnings"])
        self.assertFalse(data["ocr_performed"])

    def test_pdf_short_page_is_low_confidence(self):
        pdf = self.pdf(["X"])
        data = r3.build(pdf, "SYN-003", "DOC-PDF")
        self.assertEqual(data["pages_needing_ocr_or_manual_review"], [1])
        self.assertIn("no_readable_source_segments", data["warnings"])

    def test_duplicate_pdf_pages_reported_without_fake_missing_page(self):
        statement = "closing date: 2026/11/23. Issuing entity: Synthetic Laboratory."
        pdf = self.pdf([statement, statement])
        data = r3.build(pdf, "SYN-004", "DOC-PDF")
        self.assertEqual(data["pages_needing_ocr_or_manual_review"], [])
        self.assertTrue(any(x.startswith("repeated_text_page_2") for x in data["warnings"]))
        self.assertEqual(self.fields(data)["closing_date"]["status"], "extracted")

    def test_pdf_corrupted_header_rejected(self):
        p = self.folder / "malformed.pdf"
        p.write_bytes(b"This is not a PDF")
        with self.assertRaisesRegex(ValueError, "invalid_pdf_signature"):
            r3.build(p, "SYN-005", "DOC-PDF")

    def test_pdf_header_only_with_bad_structure_rejected(self):
        p = self.folder / "fake.pdf"
        p.write_bytes(b"%PDF-1.7\nnot really a PDF")
        with self.assertRaises(ValueError):
            r3.build(p, "SYN-006", "DOC-PDF")

    def test_office_docx_table_locations_are_not_pdf_pages(self):
        from docx import Document
        doc = Document()
        table = doc.add_table(rows=1, cols=2)
        table.cell(0, 0).text = "الجهة المستفيدة: دائرة اختبار"
        table.cell(0, 1).text = "شرط تجريبي"
        file = self.folder / "tender.docx"
        doc.save(file)
        data = r3.build(file, "SYN-007", "DOC-DOCX")
        field = self.fields(data)["entity"]
        self.assertEqual(field["status"], "extracted")
        self.assertEqual(field["evidence"][0]["page"], None)
        self.assertEqual(field["evidence"][0]["locator"], "docx:table:1:row:1")
        self.assertIn("non_pdf_page_numbers_unavailable", data["warnings"])

    def test_xlsx_does_not_evaluate_formulas(self):
        from openpyxl import Workbook
        workbook = Workbook()
        sheet = workbook.active
        sheet.title = "دعوة"
        sheet.append(["موعد الغلق: 2026/11/29", "=HYPERLINK(\"https://example.org/\", \"link\")"])
        target = self.folder / "schedule.xlsx"
        workbook.save(target)
        data = r3.build(target, "SYN-008", "DOC-XLSX")
        field = self.fields(data)["closing_date"]
        self.assertEqual(field["value"], "2026/11/29")
        self.assertNotIn("HYPERLINK", field["evidence"][0]["quote"])
        self.assertEqual(field["evidence"][0]["page"], None)

    def test_cli_output_is_valid_json_and_never_overwritten(self):
        p = self.source("الجهة المستفيدة: هيئة اختبار افتراضية\nموعد الغلق: 2026/11/22\n")
        target = self.folder / "out.json"
        cmd = [sys.executable, str(FACTORY / "r3_tender_evidence.py"), str(p),
               "--tender-ref", "SYN-009", "--file-ref", "DOC1", "--out", str(target)]
        first = subprocess.run(cmd, capture_output=True, text=True)
        self.assertEqual(first.returncode, 0, first.stderr)
        self.assertEqual(json.loads(target.read_text(encoding="utf-8"))["source"]["file_ref"], "DOC1")
        old = target.read_bytes()
        second = subprocess.run(cmd, capture_output=True, text=True)
        self.assertEqual(second.returncode, 2)
        self.assertEqual(old, target.read_bytes())

    def test_cli_rejects_fake_pdf_without_output(self):
        p = self.folder / "bad.pdf"
        p.write_bytes(b"bad")
        target = self.folder / "out.json"
        response = subprocess.run(
            [sys.executable, str(FACTORY / "r3_tender_evidence.py"), str(p),
             "--tender-ref", "SYN-009", "--file-ref", "DOC1", "--out", str(target)],
            capture_output=True, text=True)
        self.assertNotEqual(response.returncode, 0)
        self.assertFalse(target.exists())

    def test_symlink_input_refused(self):
        p = self.source("الجهة المستفيدة: دائرة الاختبار\n")
        link = self.folder / "linked.txt"
        try:
            link.symlink_to(p)
        except (OSError, NotImplementedError):
            self.skipTest("symlinks unsupported")
        with self.assertRaisesRegex(ValueError, "source_not_regular_file"):
            r3.build(link, "SYN-010", "DOC1")

    def test_identifier_validation(self):
        p = self.source("الجهة المستفيدة: دائرة الاختبار\n")
        with self.assertRaisesRegex(ValueError, "invalid_tender_or_file_ref"):
            r3.build(p, "../other", "DOC1")


if __name__ == "__main__":
    unittest.main()
