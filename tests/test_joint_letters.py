"""كتب الائتلاف: الخط والأحجام المعتمدة، العدد بدون نقاط، وصفحة وحدة لكل كتاب."""
import json
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'bot' / 'laptop' / 'factory'))
import joint_letters as jl  # noqa: E402
import preview_pdf  # noqa: E402,F401
from docx import Document  # noqa: E402
from docx.oxml.ns import qn  # noqa: E402

CFG = ROOT / 'examples' / 'joint_letters_taliaa_2026-1.json'


class JointLettersTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.cfg = json.loads(CFG.read_text(encoding='utf-8'))
        self.paths = jl.build_all(self.cfg, self.tmp.name)

    def tearDown(self):
        self.tmp.cleanup()

    def texts(self, path):
        return [p.text for p in Document(path).paragraphs]

    def test_three_letters(self):
        self.assertEqual(len(self.paths), 3)

    def test_fonts_and_sizes(self):
        d = Document(self.paths[1])
        sizes = {}
        for p in d.paragraphs:
            for r in p.runs:
                if r.text.strip():
                    self.assertEqual(r.font.name, 'Simplified Arabic')
                    sizes[r.text[:12]] = r.font.size.pt
                    if r.font.size.pt == 18:
                        self.assertTrue(r.bold, 'الجهة والموضوع غامق')
        self.assertEqual(sizes['م / عرض تجاري'[:12]], 18)
        self.assertEqual(sizes['إلى / شركة ت'], 18)
        self.assertIn(16, sizes.values())

    def test_number_blank_and_year(self):
        d = Document(self.paths[0])
        cells = [c.text for t in d.tables for row in t.rows for c in row.cells]
        self.assertIn('العدد:', '\n'.join(cells))
        self.assertNotIn('...........', '\n'.join(cells))
        self.assertIn('/   / 2026', '\n'.join(cells))

    def test_no_part4_and_both_signatures(self):
        for p in self.paths:
            body = '\n'.join(self.texts(p))
            self.assertNotIn('الجزء الرابع', body)
            sig = '\n'.join(c.text for t in Document(p).tables for row in t.rows for c in row.cells)
            self.assertIn('قيس مالك احمد', sig)
            self.assertIn('حسين حمود عبد', sig)

    def test_rtl_paragraphs_align_right_in_word(self):
        d = Document(self.paths[2])
        for p in d.element.body.iter(qn('w:p')):
            pPr = p.find(qn('w:pPr'))
            if pPr is not None and pPr.find(qn('w:bidi')) is not None:
                jc = pPr.find(qn('w:jc'))
                self.assertNotEqual(jc.get(qn('w:val')) if jc is not None else None, 'right')

    def test_commercial_wording(self):
        body = '\n'.join(self.texts(self.paths[1]))
        self.assertIn('للمناقصة', body)
        self.assertNotIn('لـالمناقصة', body)
        self.assertIn('3,358,904,220', body)


    def test_body_is_justified_with_first_line_indent(self):
        L = self.cfg['letters'][0]
        doc = Document(self.paths[0])
        body = [p for p in doc.paragraphs if p.text in L['paragraphs']]
        self.assertEqual(len(body), len(L['paragraphs']))
        for p in body:
            jc = p._p.pPr.find(qn('w:jc'))
            self.assertEqual(jc.get(qn('w:val')), 'both')
            self.assertGreater(p.paragraph_format.first_line_indent, 0)


    def test_body_regular_articles_bold_and_signature_order(self):
        import tempfile as _t
        with _t.TemporaryDirectory() as d:
            path = jl.build_letter(d + '/x.docx', 'إلى/ جهة', 'تجربة',
                                   ['استناداً إلى المادة (22/ثانياً/ج) نرجو **التمديد** فقط.'])
            doc = Document(path)
            body = [p for p in doc.paragraphs if 'استناداً' in p.text][0]
            bold = {r.text: bool(r.bold) for r in body.runs}
            self.assertTrue(bold['المادة (22/ثانياً/ج)'])
            self.assertTrue(bold['التمديد'])
            self.assertFalse(bold['استناداً إلى '])
            self.assertNotIn('**', body.text)
            cell = doc.tables[-1].rows[0].cells[0]
            self.assertEqual([p.text for p in cell.paragraphs[:3]], ['شركة شمس الهمام', 'المدير المفوض', 'قيس مالك احمد'])
            self.assertNotIn('استشاري', '\n'.join(c.text for c in doc.tables[-1].rows[0].cells))
            self.assertIn('مع الشكر والتقدير', '\n'.join(p.text for p in doc.paragraphs))

    def test_aqsa_only_letter(self):
        import tempfile as _t
        with _t.TemporaryDirectory() as d:
            doc = Document(jl.build_letter(d + '/a.docx', 'إلى/ جهة', 'تجربة', ['نص.'], company='aqsa'))
            sig = doc.tables[-1].rows[0].cells
            self.assertEqual(sig[0].text.strip(), '')
            self.assertIn('حسين حمود عبد', sig[1].text)
            foot = '\n'.join(c.text for t in doc.sections[0].footer.tables for r in t.rows for c in r.cells)
            self.assertIn('info@aqsaalfurat.com', foot)
            self.assertNotIn('shams', foot.lower())

if __name__ == '__main__':
    unittest.main()


class AttachmentsTest(unittest.TestCase):
    def test_attachments_under_closing_smaller(self):
        with tempfile.TemporaryDirectory() as d:
            doc = Document(jl.build_letter(d + '/x.docx', 'إلى/ جهة', 'تجربة',
                                           ['نص الكتاب.', 'المرفقات: كتاب المصرف.'], fs=14))
            texts = [p.text for p in doc.paragraphs]
            closing = next(i for i, t in enumerate(texts) if 'مع الشكر والتقدير' in t)
            att = texts.index('المرفقات: كتاب المصرف.')
            self.assertEqual(att, closing + 1)
            size = doc.paragraphs[att].runs[0].font.size.pt
            self.assertLess(size, 14)


class PreviewFontTest(unittest.TestCase):
    """المعاينة لازم تطلع بخط النسخ المرفق، مو بالخط العريض البديل."""

    def test_preview_uses_bundled_naskh(self):
        import shutil
        if not (shutil.which('soffice') or shutil.which('libreoffice')):
            self.skipTest('LibreOffice not installed')
        import preview_pdf
        with tempfile.TemporaryDirectory() as d:
            path = jl.build_letter(d + '/x.docx', 'إلى/ جهة', 'تجربة', ['نص الكتاب.'])
            pdf = preview_pdf.preview(path, d)
            self.assertIn(b'NotoNaskhArabic', pdf.read_bytes())


class LamMaddaBoldTest(unittest.TestCase):
    """«للمادة (..)» و«بالمادة (..)» تطلع غامق مثل «المادة (..)»."""
    def test_prefixed_articles_bold(self):
        for t in ('وفقاً للمادة (23/رابعاً) من', 'عملاً بالمادة (22) من', 'استناداً إلى المادة (23/أولاً)'):
            self.assertEqual(len(list(jl.BOLD_RE.finditer(t))), 1, t)


class SignExtraTest(unittest.TestCase):
    """sign_extra يزيد الفراغ فوك الأسماء (حتى تنزل يم الخط الأخضر)."""
    def test_sign_extra_adds_space(self):
        with tempfile.TemporaryDirectory() as d:
            a = Document(jl.build_letter(d + '/a.docx', 'إلى/ جهة', 'تجربة', ['نص.', 'المرفقات: كتاب.'], fs=14))
            b = Document(jl.build_letter(d + '/b.docx', 'إلى/ جهة', 'تجربة', ['نص.', 'المرفقات: كتاب.'], fs=14,
                                         sign_extra=20))
            pa = next(p for p in a.paragraphs if p.text.startswith('المرفقات'))
            pb = next(p for p in b.paragraphs if p.text.startswith('المرفقات'))
            self.assertEqual(pb.paragraph_format.space_after.pt - pa.paragraph_format.space_after.pt, 20)
