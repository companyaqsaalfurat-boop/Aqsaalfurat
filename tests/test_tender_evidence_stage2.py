import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
EXTRACT = ROOT / "bot/laptop/factory/tender_evidence_extract.py"

class Stage2Test(unittest.TestCase):
    def extract(self, path, ref="DOC-01"):
        output = path.parent / "manifest.json"
        result = subprocess.run([sys.executable, str(EXTRACT),
                                 "--document", f"{ref}={path}",
                                 "--output", str(output)],
                                capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        return json.loads(output.read_text(encoding="utf8"))

    def test_xlsx_source_location_and_sha(self):
        from openpyxl import Workbook
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp)/"sample.xlsx"
            wb=Workbook();ws=wb.active;ws.title="مواد"
            ws.append(["رقم البند","المادة","الوحدة","الكمية"])
            ws.append(["BOQ-1","سلك نحاس 10 ملم","kg",12.5])
            wb.save(p)
            m=self.extract(p)
            d=m["documents"][0]
            self.assertEqual(d["boq_candidates"][0]["quantity"],"12.5")
            self.assertEqual(d["boq_candidates"][0]["locator"],"xlsx:sheet:مواد:row:2")
            self.assertEqual(len(d["sha256"]),64)
            self.assertEqual(m["paid_model_calls"],0)

    def test_xlsx_formula_never_interpreted(self):
        from openpyxl import Workbook
        with tempfile.TemporaryDirectory() as tmp:
            p=Path(tmp)/"formula.xlsx"
            wb=Workbook();ws=wb.active
            ws.append(["المادة","الوحدة","الكمية"])
            ws.append(["محولة","pcs","=2+2"])
            wb.save(p)
            self.assertEqual(self.extract(p)["documents"][0]["boq_candidates"],[])

    def test_docx_table_with_locator(self):
        from docx import Document
        with tempfile.TemporaryDirectory() as tmp:
            p=Path(tmp)/"test.docx"
            doc=Document();table=doc.add_table(rows=2, cols=3)
            for i,v in enumerate(["المادة","الوحدة","الكمية"]):table.cell(0,i).text=v
            for i,v in enumerate(["صندوق","pcs","7"]):table.cell(1,i).text=v
            doc.save(p)
            self.assertEqual(self.extract(p)["documents"][0]["boq_candidates"][0]["locator"],
                             "docx:table:1:row:2")

    def test_pdf_scanned_page_needs_ocr(self):
        import fitz
        with tempfile.TemporaryDirectory() as tmp:
            p=Path(tmp)/"blank.pdf"
            doc=fitz.open();doc.new_page();doc.save(p);doc.close()
            d=self.extract(p)["documents"][0]
            self.assertIn("needs_ocr_page_1",d["warnings"])
            self.assertEqual(d["boq_candidates"],[])

    def test_unknown_extension_rejected(self):
        with tempfile.TemporaryDirectory() as tmp:
            p=Path(tmp)/"cmd.exe";p.write_text("hello")
            result=subprocess.run([sys.executable,str(EXTRACT),
                                  "--document",f"DOC-01={p}",
                                  "--output",str(Path(tmp)/"out.json")],
                                 capture_output=True, text=True)
            self.assertNotEqual(result.returncode,0)

if __name__=="__main__":
    unittest.main()
