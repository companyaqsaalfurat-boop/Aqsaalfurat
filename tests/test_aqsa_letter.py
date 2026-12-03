"""كتاب أقصى لحالها على الفورمة الرسمية (aqsa_letter.py): الترتيب، الاتجاه، الغامق، والتذييل."""
import json
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'bot' / 'laptop' / 'factory'))
import aqsa_letter as al  # noqa: E402
from docx import Document  # noqa: E402


class AqsaLetterTest(unittest.TestCase):
    def build(self, name):
        cfg = json.loads((ROOT / 'examples' / name).read_text(encoding='utf-8'))
        tmp = Path(tempfile.mkdtemp())
        return al.build(cfg, tmp / cfg['file']), cfg

    def test_order_and_bold(self):
        path, cfg = self.build('aqsa_letter_takhweel.json')
        texts = [p.text for p in Document(str(path)).paragraphs]
        self.assertEqual(texts[0], 'العدد:')
        self.assertTrue(texts[1].startswith('التاريخ:'))
        self.assertEqual(texts[2], cfg['to'])
        self.assertEqual(texts[3], cfg['subject'])
        self.assertEqual(texts[4], 'تحية طيبة :')
        self.assertEqual(texts[-2:], ['المدير المفوض', 'حسين حمود عبد'])
        paras = Document(str(path)).paragraphs
        body = paras[5]
        self.assertTrue(all(r.bold for r in body.runs))          # النص كله غامق (خط حارث 2026-12-03)
        self.assertNotIn('**', body.text)
        self.assertEqual({r.font.name for r in body.runs}, {'Arial'})
        self.assertEqual(body.runs[0].font.size.pt, 16)
        for i in (2, 3, 4, -1, -2):                              # الى، م/، التحية، التوقيع
            self.assertEqual(paras[i].runs[0].font.name, 'PT Bold Heading')
            self.assertEqual(paras[i].runs[0].font.size.pt, 14)
        self.assertEqual(paras[0].runs[0].font.name, 'Times New Roman')

    def test_bidi_first_and_footer(self):
        path, _ = self.build('aqsa_letter_kashf_hisab.json')
        with zipfile.ZipFile(path) as z:
            doc = z.read('word/document.xml').decode('utf-8')
            footers = ''.join(z.read(n).decode('utf-8') for n in z.namelist() if n.startswith('word/footer'))
        self.assertIn('<w:pPr><w:bidi/>', doc)          # الـ Word يقرا الاتجاه
        self.assertIn('info@aqsaalfurat.com', footers)
        self.assertNotIn('gmail', footers)
        self.assertNotIn('حسين حمود', footers)          # التوقيع بالكتاب مو بالتذييل


if __name__ == '__main__':
    unittest.main()
