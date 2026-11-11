"""كتب الائتلاف: الخط والأحجام المعتمدة، العدد بدون نقاط، وصفحة وحدة لكل كتاب."""
import json
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'bot' / 'laptop' / 'factory'))
import joint_letters as jl  # noqa: E402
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
                    self.assertTrue(r.bold)
                    sizes[r.text[:12]] = r.font.size.pt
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


if __name__ == '__main__':
    unittest.main()
