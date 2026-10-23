"""Synthetic PDF smoke coverage for local tender source extraction (no business data)."""
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "bot" / "laptop" / "factory"))
from tender_evidence_extract import extract_one


class PdfEvidenceSmokeTests(unittest.TestCase):
    def test_pdf_produces_navigation_evidence_not_fabricated_boq(self):
        import fitz
        with tempfile.TemporaryDirectory(prefix="suhail-pdf-audit-") as temp:
            pdf = Path(temp) / "DEMO_ONLY.pdf"
            doc = fitz.open()
            try:
                page = doc.new_page()
                page.insert_text((72, 72), "Synthetic tender evidence page")
                doc.save(pdf)
            finally:
                doc.close()
            result = extract_one("PDF-TEST", pdf)
            self.assertEqual(result["format"], "pdf")
            self.assertEqual(result["boq_candidates"], [])
            self.assertTrue(result["page_evidence"][0]["has_selectable_text"])
            self.assertTrue(result["needs_human_review"])
            self.assertIn("pdf_table_rows_not_auto_extracted", result["warnings"])


if __name__ == "__main__":
    unittest.main()
