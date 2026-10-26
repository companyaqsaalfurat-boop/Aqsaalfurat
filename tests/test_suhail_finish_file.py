import importlib.util
import sys
import unittest
import tempfile
import importlib.util as import_util
from pathlib import Path
from docx import Document
from docx.enum.text import WD_ALIGN_PARAGRAPH

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "suhail_document_style.py"
spec = importlib.util.spec_from_file_location("suhail_document_style", SCRIPT)
style = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = style
spec.loader.exec_module(style)

SETTINGS = {"font": "Arial", "size": 18, "spacing": 1.35,
            "break_colon": False, "headings": "structured"}

class FinishFileQualityTest(unittest.TestCase):
    @unittest.skipUnless(import_util.find_spec("fitz"), "PyMuPDF unavailable")
    def test_pdf_signature_rule_outside_text_is_preserved(self):
        import fitz
        with tempfile.TemporaryDirectory() as folder:
            folder = Path(folder)
            pdf = fitz.open()
            page = pdf.new_page(width=595, height=842)
            page.insert_text((220, 150), "Body", fontsize=12)
            page.draw_line((180, 700), (420, 700), width=1)
            source = folder / "signed.pdf"
            pdf.save(source)
            pdf.close()
            output, _, _ = style.pdf_enlarge_layout(source, folder)
            with fitz.open(output) as result:
                # At 72 DPI a scaled 1-point stroke may be entirely antialiased.
                pix = result[0].get_pixmap(matrix=fitz.Matrix(2, 2), colorspace=fitz.csGRAY, alpha=False)
                samples = pix.samples
                longest = 0
                for y in range(pix.height):
                    run = 0
                    for value in samples[y * pix.stride:y * pix.stride + pix.width]:
                        run = run + 1 if value < 100 else 0
                        longest = max(longest, run)
                self.assertGreater(longest, 180, "signature rule was clipped out")

    def test_numeric_facts_cannot_change_even_after_rewrite_approval(self):
        doc = Document()
        p = doc.add_paragraph("بتاريخ 2026/10/26 المبلغ 1250000 دينار والمدة 70 يوماً.")
        before = p.text
        with self.assertRaisesRegex(style.StyleError, "REWRITE_NUMERIC_FACTS_CHANGED"):
            style.apply_rewrite(doc, {"source": before,
                                     "replacement": before.replace("2026", "2027")})
        self.assertEqual(p.text, before)

    def test_exact_approved_rewrite_on_new_document_only(self):
        doc = Document()
        p = doc.add_paragraph("تحية طيبة، يرجى مراجعة المرفقات.")
        original = p.text
        self.assertEqual(style.apply_rewrite(doc, {
            "source": "يرجى مراجعة المرفقات.",
            "replacement": "يرجى التفضل بمراجعة المرفقات."}), 1)
        self.assertEqual(p.text, "تحية طيبة، يرجى التفضل بمراجعة المرفقات.")
        self.assertEqual(original, "تحية طيبة، يرجى مراجعة المرفقات.")

    def test_ambiguous_or_missing_rewrite_refused(self):
        doc = Document()
        doc.add_paragraph("نرجو مراجعة الوثائق والمرفقات.")
        doc.add_paragraph("نرجو مراجعة الوثائق والمرفقات.")
        for text in ["نرجو مراجعة الوثائق والمرفقات.", "نرجو تفاصيل أُخرى."]:
            with self.assertRaises(style.StyleError):
                style.apply_rewrite(doc, {"source": text, "replacement": "نص جديد."})
        self.assertEqual(len(doc.paragraphs), 2)

    def test_structured_heading_preserves_centering_and_meaning(self):
        doc = Document()
        title = doc.add_paragraph("كتاب رسمي", style="Heading 1")
        title.alignment = WD_ALIGN_PARAGRAPH.CENTER
        body = doc.add_paragraph("الموضوع: بشأن مراجعة الأوراق")
        content = doc.add_paragraph("المبالغ 1250000 دينار، والمدة 70 يوماً.")
        original = content.text
        report = style.apply_format(doc, SETTINGS)
        self.assertEqual(report["paragraphs_formatted"], 3)
        self.assertEqual(title.alignment, WD_ALIGN_PARAGRAPH.CENTER)
        self.assertTrue(title.paragraph_format.keep_with_next)
        self.assertTrue(body.paragraph_format.keep_with_next)
        self.assertEqual(content.text, original)
        self.assertGreaterEqual(content.runs[0].font.size.pt, 18)

    def test_refuses_unknown_heading_option(self):
        with self.assertRaises(style.StyleError):
            style.validate_settings({**SETTINGS, "headings": "magical-rewrite"})

    def test_does_not_replace_split_styled_paragraph(self):
        doc = Document()
        p = doc.add_paragraph("هذا ")
        p.add_run("نص ")
        p.add_run("رسمي")
        with self.assertRaises(style.StyleError):
            style.apply_rewrite(doc, {
                "source": "هذا نص رسمي",
                "replacement": "نص مقترح"})
        self.assertEqual(p.text, "هذا نص رسمي")

if __name__ == "__main__":
    unittest.main()
